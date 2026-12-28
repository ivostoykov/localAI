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

    function problem(root, args) {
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
        function check(node, value, path, depth) {
            spend();
            if (depth > 48) throw new Error('Depth limit');
            const label = path ? JSON.stringify(path.slice(0, 200)) : 'The arguments';
            if (typeof node === 'boolean') return node ? null : label + ' is not allowed';
            const child = (schema, data = value, location = path) => check(schema, data, location, depth + 1);
            const field = key => path ? path + '.' + key : key;
            if (node.$ref) {
                if (!targets.has(node.$ref)) targets.set(node.$ref, resolve(root, node.$ref));
                const issue = child(targets.get(node.$ref));
                if (issue) return issue;
            }
            if (Array.isArray(node.type)) spend(node.type.length);
            if (node.type && ![node.type].flat().some(t => types[t](value))) {
                return label + ' must have type ' + [node.type].flat().join(' or ');
            }
            if (Object.hasOwn(node, 'const') && compare(node.const) !== compare(value)) {
                return label + ' must equal ' + JSON.stringify(node.const);
            }
            if (node.enum) {
                const expected = compare(value);
                if (!node.enum.some(item => { spend(); return compare(item) === expected; })) {
                    return label + ' must be one of ' + JSON.stringify(node.enum);
                }
            }
            for (const branch of node.allOf || []) {
                const issue = child(branch);
                if (issue) return issue;
            }
            for (const rule of ['anyOf', 'oneOf']) {
                if (!node[rule]) continue;
                let matches = 0, reasons = '';
                for (const branch of node[rule]) {
                    const issue = child(branch);
                    if (issue) {
                        if (reasons.length < 450) reasons += (reasons ? ' or ' : '') + issue.slice(0, 450);
                    } else {
                        matches++;
                        if (rule === 'anyOf') break;
                    }
                }
                if (!matches) return reasons;
                if (matches > 1) {
                    const choices = node.oneOf.slice(0, 12).map(branch => {
                        if (branch.enum) return JSON.stringify(branch.enum);
                        if (Object.hasOwn(branch, 'const')) return JSON.stringify(branch.const);
                        return branch.type || branch.$ref || 'schema';
                    });
                    return label + ' must match exactly one alternative from ' + choices.join(', ');
                }
            }
            function bounds(count, min, max, unit) {
                if (count < min) return label + ' must have at least ' + min + ' ' + unit;
                if (count > max) return label + ' must have at most ' + max + ' ' + unit;
            }
            if (typeof value === 'number') {
                if (value < node.minimum) return label + ' must be at least ' + node.minimum;
                if (value > node.maximum) return label + ' must be at most ' + node.maximum;
            }
            if (typeof value === 'string') {
                spend(Math.ceil(value.length / 256));
                return bounds(Array.from(value).length, node.minLength, node.maxLength, 'characters');
            }
            if (Array.isArray(value)) {
                spend(value.length);
                const issue = bounds(value.length, node.minItems, node.maxItems, 'items');
                if (issue) return issue;
                if (node.uniqueItems && new Set(value.map(v => canonical(v))).size !== value.length) {
                    return label + ' must contain unique items';
                }
                if (node.items !== undefined) {
                    for (let i = 0; i < value.length; i++) {
                        const item = child(node.items, value[i], path + '[' + i + ']');
                        if (item) return item;
                    }
                }
            }
            if (object(value)) {
                const keys = Object.keys(value);
                spend(keys.length + (node.required?.length || 0));
                const issue = bounds(keys.length, node.minProperties, node.maxProperties, 'properties');
                if (issue) return issue;
                for (const key of node.required || []) {
                    if (!Object.hasOwn(value, key)) return JSON.stringify(field(key)) + ' is required';
                }
                for (const key of keys) {
                    if (node.propertyNames !== undefined) {
                        const nameIssue = child(node.propertyNames, key, field(key));
                        if (nameIssue) return nameIssue;
                    }
                    const known = Object.hasOwn(node.properties || {}, key);
                    if (!known && node.additionalProperties === false) return JSON.stringify(field(key)) + ' is an unknown property';
                    const schema = known ? node.properties[key] : node.additionalProperties;
                    if (schema !== undefined) {
                        const fieldIssue = child(schema, value[key], field(key));
                        if (fieldIssue) return fieldIssue;
                    }
                }
            }
            return null;
        }
        try {
            if (!object(args)) return 'The arguments must be a JSON object';
            if (bytes(canonical(args)) > 65536) return 'The arguments exceed 64 KiB';
            if (unsupported(root)) return 'This tool uses an unsupported schema';
            return check(root, args, '', 0);
        } catch { return 'The arguments or schema exceed the validation complexity limit'; }
    }
    const valid = (root, args) => !problem(root, args);
    return { valid, problem, unsupported, canonical, bytes };
})();
