const mcpOAuth = (() => {
    const fail = code => { throw new mcpClient.ProtocolError(code); };
    const printable = value => typeof value === 'string' && /^[!-~]+$/.test(value);
    const validScopes = value => typeof value === 'string' && !/[^\x21\x23-\x5b\x5d-\x7e ]/.test(value);
    const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
    const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

    function https(value) {
        if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s#\\]/.test(value) || !URL.canParse(value)) fail('oauth-discovery');
        const url = new URL(value);
        if (url.username || url.password) fail('oauth-discovery');
        return url;
    }

    async function request(url, signal, code, body, limit = 20000) {
        const deadline = AbortSignal.timeout(limit);
        const combined = AbortSignal.any([signal, deadline]);
        try {
            combined.throwIfAborted();
            const response = await fetch(https(url).href, {
                credentials: 'omit', redirect: 'manual', cache: 'no-store', referrerPolicy: 'no-referrer',
                signal: combined, ...(body && { method: 'POST', body,
                    ...(typeof body === 'string' && { headers: { 'Content-Type': 'application/json' } }) })
            });
            if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
                response.body?.cancel().catch(() => {});
                fail(code);
            }
            if (code === 'oauth-discovery' && [404, 405].includes(response.status)) {
                response.body?.cancel().catch(() => {});
                return null;
            }
            const raw = await mcpClient.read(response, false, null, 256 * 1024);
            let data;
            try { data = JSON.parse(raw); } catch { fail(code); }
            if (!data || typeof data !== 'object' || Array.isArray(data)) fail(code);
            if (!response.ok || data.error) {
                if (data.error === 'invalid_client') fail('invalid-client');
                if (data.error === 'invalid_grant' && body?.get?.('grant_type') === 'refresh_token') fail('sign-in-expired');
                fail(code);
            }
            return data;
        } catch (error) {
            if (error instanceof mcpClient.ProtocolError) throw error;
            fail(signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'unreachable');
        }
    }

    async function metadata(urls, signal) {
        for (const url of urls) {
            const data = await request(url, signal, 'oauth-discovery');
            if (data) return data;
        }
        fail('oauth-discovery');
    }

    async function discover(row, signal) {
        const challenge = await mcpClient.challenge({ ...row, oauth: null }, fetch, signal, { name: 'localAI', version: chrome.runtime.getManifest().version });
        const server = https(row.url);
        const root = server.origin + '/.well-known/oauth-protected-resource';
        const resourceInfo = await metadata(challenge.resource_metadata !== undefined ? [challenge.resource_metadata]
            : server.pathname === '/' ? [root] : [root + server.pathname, root], signal);
        const { resource, authorization_servers, scopes_supported } = resourceInfo;
        const target = https(resource);
        if (target.origin !== server.origin || (target.href !== server.href &&
            (target.href.includes('?') || !server.pathname.startsWith(target.pathname.replace(/\/$/, '') + '/')))) fail('oauth-discovery');
        if (!Array.isArray(authorization_servers)) fail('oauth-discovery');
        const issuer = authorization_servers[0];
        const auth = https(issuer);
        if (issuer.includes('?')) fail('oauth-discovery');
        const path = auth.pathname.replace(/\/$/, '');
        const prefix = auth.origin + '/.well-known/';
        const config = await metadata([prefix + 'oauth-authorization-server' + path, prefix + 'openid-configuration' + path,
            ...(path ? [auth.origin + path + '/.well-known/openid-configuration'] : [])], signal);
        const methods = config.code_challenge_methods_supported;
        if (config.issuer !== issuer || !Array.isArray(methods) || !methods.includes('S256')) fail('oauth-discovery');
        const endpoint = https(config.authorization_endpoint);
        const tokenUrl = https(config.token_endpoint).href;
        const revokeUrl = config.revocation_endpoint === undefined ? null : https(config.revocation_endpoint).href;
        if (scopes_supported !== undefined && (!Array.isArray(scopes_supported) ||
            !scopes_supported.every(scope => printable(scope) && validScopes(scope)))) fail('oauth-discovery');
        const scope = row.requestedScopes || challenge.scope || (Array.isArray(scopes_supported) ? scopes_supported.join(' ') : '');
        if (!validScopes(scope)) fail('oauth-discovery');
        return { config, endpoint, scope, issuer, resource, tokenUrl, revokeUrl };
    }

    async function register(row, provider, callback, signal) {
        const { issuer, config } = provider;
        if (row.registration?.issuer === issuer && row.registration.callback === callback) return row.registration;
        if (!config.registration_endpoint) fail('registration-unsupported');
        const data = await request(config.registration_endpoint, signal, 'registration-failed', JSON.stringify({
            client_name: 'Local AI helper', redirect_uris: [callback], token_endpoint_auth_method: 'none',
            application_type: 'web', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']
        }));
        if (!printable(data.client_id) || (data.token_endpoint_auth_method && data.token_endpoint_auth_method !== 'none')) fail('registration-failed');
        return { issuer, callback, clientId: data.client_id };
    }

    function launch(url, signal) {
        return new Promise((resolve, reject) => {
            const cancel = () => reject(new mcpClient.ProtocolError('cancelled'));
            if (signal.aborted) return cancel();
            signal.addEventListener('abort', cancel, { once: true });
            chrome.identity.launchWebAuthFlow({ url, interactive: true }, result => {
                signal.removeEventListener('abort', cancel);
                resolve(chrome.runtime.lastError ? null : result);
            });
        });
    }

    function validate(result, callback, state, provider) {
        if (!result.startsWith(callback + '?') || result.includes('#')) fail('sign-in-failed');
        const params = new URL(result).searchParams;
        if (new Set(params.keys()).size !== params.size || params.get('state') !== state ||
            ((params.has('iss') || provider.config.authorization_response_iss_parameter_supported) &&
                params.get('iss') !== provider.issuer)) fail('sign-in-failed');
        if (params.get('error') === 'invalid_client') fail('invalid-client');
        if (params.get('error') === 'access_denied') fail('sign-in-cancelled');
        if (params.has('error') || !printable(params.get('code'))) fail('sign-in-failed');
        return params.get('code');
    }

    async function tokens(provider, clientId, grant, state) {
        const { issuer, resource, tokenUrl, revokeUrl } = provider;
        // Let an in-flight exchange finish so a cancelled operation can revoke its result.
        const data = await request(tokenUrl, new AbortController().signal, 'sign-in-failed',
            new URLSearchParams({ client_id: clientId, resource, ...grant }));
        const { access_token, refresh_token, expires_in, scope } = data;
        if (!printable(access_token) || data.token_type?.toLowerCase?.() !== 'bearer' ||
            (refresh_token !== undefined && !printable(refresh_token)) ||
            (expires_in !== undefined && (!Number.isSafeInteger(expires_in) || expires_in < 0)) ||
            (scope !== undefined && (!validScopes(scope) || [access_token, refresh_token, grant.code, grant.code_verifier,
                state, provider.access, provider.refresh].some(secret => secret && scope.includes(secret))))) fail('sign-in-failed');
        return { issuer, resource, tokenUrl, revokeUrl, clientId, access: access_token,
            refresh: refresh_token ?? provider.refresh, expires: expires_in === undefined ? null : Date.now() + expires_in * 1000,
            scopes: scope === undefined ? provider.scopes ?? null : scope.split(' ').filter(Boolean) };
    }

    async function signIn(row, signal, remember) {
        const discovery = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
        const provider = await discover(row, discovery);
        const callback = chrome.identity.getRedirectURL();
        const registration = await register(row, provider, callback, discovery);
        await remember(registration);
        const { clientId } = registration;
        const state = random(), verifier = random();
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
        const { endpoint, scope, resource } = provider;
        const params = { response_type: 'code', client_id: clientId, redirect_uri: callback, state, resource,
            code_challenge_method: 'S256', code_challenge: encode(new Uint8Array(digest)), ...(scope && { scope }) };
        endpoint.searchParams.delete('scope');
        for (const [key, value] of Object.entries(params)) endpoint.searchParams.set(key, value);
        const result = await launch(endpoint.href, signal);
        if (!result) {
            await remember(null);
            fail('sign-in-cancelled');
        }
        const code = validate(result, callback, state, provider);
        if (signal.aborted) fail('cancelled');
        return tokens(provider, clientId, { grant_type: 'authorization_code', code, redirect_uri: callback, code_verifier: verifier }, state);
    }

    function refresh(oauth) {
        if (!oauth?.refresh) fail('sign-in-expired');
        return tokens(oauth, oauth.clientId, { grant_type: 'refresh_token', refresh_token: oauth.refresh });
    }

    function revoke(oauth) {
        if (!oauth?.revokeUrl) return;
        for (const token of [oauth.refresh, oauth.access]) {
            if (token) request(oauth.revokeUrl, new AbortController().signal, 'sign-in-failed',
                new URLSearchParams({ client_id: oauth.clientId, token }), 2000).catch(() => {});
        }
    }
    return { signIn, refresh, revoke, validScopes };
})();
