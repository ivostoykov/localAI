const mcpSchema = (() => {
    const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    const bytes = text => new TextEncoder().encode(text).length;
    const types = {
        object, array: Array.isArray, integer: Number.isSafeInteger, number: Number.isFinite,
        string: value => typeof value === 'string', boolean: value => typeof value === 'boolean', null: value => value === null
    };
    const limits = ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties'];
    const metadata = new Set(['$schema', '$comment', 'description', 'title', 'default', 'examples', 'deprecated',
        'readOnly', 'writeOnly', 'x-mcp-header', 'pattern', 'format', 'const']);

    function canonical(value, depth = 0) {
        if (depth > 64) throw new Error('Depth limit');
        if (Array.isArray(value)) return '[' + value.map(v => canonical(v, depth + 1)).join(',') + ']';
        if (object(value)) return '{' + Object.keys(value).sort()
            .map(key => JSON.stringify(key) + ':' + canonical(value[key], depth + 1)).join(',') + '}';
        return JSON.stringify(value);
    }

    function resolve(root, path) {
        if (typeof path !== 'string' || !/^#\/(\$defs|definitions)\//.test(path)) return;
        let node = root;
        for (const part of path.slice(2).split('/')) {
            const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
            if (!node || !Object.hasOwn(node, key)) return;
            node = node[key];
        }
        return node;
    }

    function unsupported(root) {
        let budget = 10000;
        const schemas = new Set(), references = [];
        function visit(node, depth) {
            if (--budget < 0 || depth > 48) return 'schema complexity';
            if (typeof node === 'boolean') return null;
            if (!object(node)) return 'schema';
            schemas.add(node);
            for (const [key, value] of Object.entries(node)) {
                if (metadata.has(key)) continue;
                let children = [];
                if (['properties', '$defs', 'definitions'].includes(key) && object(value)) children = Object.values(value);
                else if (['items', 'additionalProperties', 'propertyNames'].includes(key)) children = [value];
                else if (['oneOf', 'allOf', 'anyOf'].includes(key) && Array.isArray(value) && value.length) children = value;
                else if (key === '$ref') references.push(resolve(root, value));
                else if (key === 'type' && [value].flat().length && [value].flat().every(t => typeof t === 'string' && Object.hasOwn(types, t))) continue;
                else if (key === 'enum' && Array.isArray(value) && value.length) continue;
                else if (key === 'required' && Array.isArray(value) && value.every(k => typeof k === 'string')) continue;
                else if (key === 'uniqueItems' && typeof value === 'boolean') continue;
                else if (['minimum', 'maximum'].includes(key) && Number.isFinite(value)) continue;
                else if (limits.includes(key) && Number.isSafeInteger(value) && value >= 0) continue;
                else return key || 'empty keyword';
                for (const child of children) {
                    const issue = visit(child, depth + 1);
                    if (issue) return issue;
                }
            }
            return null;
        }
        const issue = visit(root, 0);
        if (issue) return issue;
        return references.some(target => typeof target !== 'boolean' && !schemas.has(target)) ? '$ref' : null;
    }

    function valid(root, args) {
        let budget = 20000;
        function spend(cost = 1) {
            budget -= cost;
            if (budget < 0) throw new Error('Work limit');
        }
        const targets = new Map(), serialised = new Map();
        function compare(value) {
            if (!serialised.has(value)) serialised.set(value, canonical(value));
            const text = serialised.get(value);
            spend(Math.ceil(text.length / 256));
            return text;
        }
        function matches(node, value, depth) {
            spend();
            if (depth > 48) throw new Error('Depth limit');
            if (typeof node === 'boolean') return node;
            const check = (child, data) => matches(child, data, depth + 1);
            if (node.$ref) {
                if (!targets.has(node.$ref)) targets.set(node.$ref, resolve(root, node.$ref));
                if (!check(targets.get(node.$ref), value)) return false;
            }
            if (Array.isArray(node.type)) spend(node.type.length);
            if (node.type && ![node.type].flat().some(t => types[t](value))) return false;
            if (Object.hasOwn(node, 'const') && compare(node.const) !== compare(value)) return false;
            if (node.enum) {
                const expected = compare(value);
                if (!node.enum.some(item => { spend(); return compare(item) === expected; })) return false;
            }
            if (node.allOf && !node.allOf.every(child => check(child, value))) return false;
            if (node.anyOf && !node.anyOf.some(child => check(child, value))) return false;
            if (node.oneOf && node.oneOf.filter(child => check(child, value)).length !== 1) return false;
            if (typeof value === 'number' && (value < node.minimum || value > node.maximum)) return false;
            if (typeof value === 'string') {
                spend(Math.ceil(value.length / 256));
                const length = Array.from(value).length;
                if (length < node.minLength || length > node.maxLength) return false;
            }
            if (Array.isArray(value)) {
                spend(value.length);
                if (value.length < node.minItems || value.length > node.maxItems) return false;
                if (node.uniqueItems && new Set(value.map(v => canonical(v))).size !== value.length) return false;
                if (node.items !== undefined && !value.every(item => check(node.items, item))) return false;
            }
            if (object(value)) {
                const keys = Object.keys(value);
                spend(keys.length + (node.required?.length || 0));
                if (keys.length < node.minProperties || keys.length > node.maxProperties) return false;
                if (node.required?.some(key => !Object.hasOwn(value, key))) return false;
                for (const key of keys) {
                    if (node.propertyNames !== undefined && !check(node.propertyNames, key)) return false;
                    const child = Object.hasOwn(node.properties || {}, key) ? node.properties[key] : node.additionalProperties;
                    if (child !== undefined && !check(child, value[key])) return false;
                }
            }
            return true;
        }
        try {
            return object(args) && bytes(canonical(args)) <= 65536 && !unsupported(root) && matches(root, args, 0);
        } catch { return false; }
    }
    return { valid, unsupported, canonical, bytes };
})();
