import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";

globalThis.crypto ??= webcrypto;

const USER = {
    id: "user-123",
    email: "user@example.com",
    name: "Test User",
    pictureUrl: null
};

const AUTHENTICATED_SESSION = {
    authenticated: true,
    user: USER,
    session: {
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        absoluteExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    }
};

let originalFetch;
let originalLocalStorage;
let originalChrome;
let originalWindow;
let originalDocument;
let originalBroadcastChannel;
let originalNavigatorDescriptor;
let chromeMock;
let moduleSequence = 0;

function response(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" }
    });
}

// Each test gets a fresh bundled module/runtime, so the singleton state from
// one test cannot leak into another test.
async function createClient() {
    const sdk = await import(
        "../dist/index.js?test=" + (++moduleSequence)
    );

    return {
        NinjaAuth: sdk.NinjaAuth,
        completeWebAuthCallback: sdk.completeWebAuthCallback,
        auth: new sdk.NinjaAuth()
    };
}

async function initialize(overrides = {}) {
    const client = await createClient();

    // Every test selects its platform explicitly. Platform-default behavior
    // is tested separately with createClient() and no platform override.
    const result = client.auth.init({
        clientId: "test-client",
        redirectUri: "https://example.com/callback",
        environment: "development",
        ...overrides
    });

    assert.strictEqual(result, client.auth);
    return client;
}

function createMemoryStorage() {
    const values = new Map();
    return {
        getItem(key) { return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { values.set(String(key), String(value)); },
        removeItem(key) { values.delete(key); },
        clear() { values.clear(); },
        key(index) { return Array.from(values.keys())[index] ?? null; },
        get length() { return values.size; }
    };
}

function createChromeMock() {
    const transactions = new Map();
    const runtimeMessages = [];
    const createEvent = () => {
        const listeners = new Set();
        return {
            addListener(listener) { listeners.add(listener); },
            removeListener(listener) { listeners.delete(listener); },
            dispatch(...args) {
                for (const listener of listeners) listener(...args);
            }
        };
    };

    return {
        transactions,
        runtime: {
            id: "test-extension",
            messages: runtimeMessages,
            sendMessage: async (message) => { runtimeMessages.push(message); },
            onMessage: createEvent(),
            onStartup: createEvent(),
            onInstalled: createEvent()
        },
        identity: {
            launchWebAuthFlow: async ({ url }) => {
                const authorizationUrl = new URL(url);
                const callbackUrl = new URL(
                    authorizationUrl.searchParams.get("redirect_uri")
                );

                callbackUrl.searchParams.set("code", "authorization-code");
                callbackUrl.searchParams.set(
                    "state",
                    authorizationUrl.searchParams.get("state")
                );

                return callbackUrl.toString();
            }
        },
        storage: {
            session: {
                set: async (items) => {
                    for (const [key, value] of Object.entries(items)) {
                        transactions.set(key, value);
                    }
                },
                get: async (key) => ({
                    [key]: transactions.get(key)
                }),
                remove: async (key) => {
                    transactions.delete(key);
                }
            }
        }
    };
}

test.beforeEach(() => {
    originalFetch = globalThis.fetch;
    originalLocalStorage = globalThis.localStorage;
    globalThis.localStorage = createMemoryStorage();
    originalChrome = globalThis.chrome;
    originalWindow = globalThis.window;
    originalDocument = globalThis.document;
    originalBroadcastChannel = globalThis.BroadcastChannel;
    originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    chromeMock = createChromeMock();
    globalThis.chrome = chromeMock;
});

test.afterEach(() => {
    globalThis.fetch = originalFetch;

    if (originalLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalLocalStorage;

    if (originalChrome === undefined) {
        delete globalThis.chrome;
    } else {
        globalThis.chrome = originalChrome;
    }

    if (originalWindow === undefined) {
        delete globalThis.window;
    } else {
        globalThis.window = originalWindow;
    }

    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;

    if (originalBroadcastChannel === undefined) delete globalThis.BroadcastChannel;
    else globalThis.BroadcastChannel = originalBroadcastChannel;

    if (originalNavigatorDescriptor) {
        Object.defineProperty(globalThis, "navigator", originalNavigatorDescriptor);
    } else {
        delete globalThis.navigator;
    }
});

// Singleton and initialization contract

test("exports the NinjaAuth class and does not expose the old static init API", async () => {
    const { NinjaAuth } = await createClient();

    assert.equal(typeof NinjaAuth, "function");
    assert.equal(typeof NinjaAuth.init, "undefined");
    assert.equal(typeof NinjaAuth.prototype.init, "function");
    assert.equal(typeof NinjaAuth.prototype.login, "function");
    assert.equal(typeof NinjaAuth.prototype.getSession, "function");
    assert.equal(typeof NinjaAuth.prototype.logout, "function");
});

test("the public constructor returns the same singleton instance", async () => {
    const { NinjaAuth, auth } = await createClient();
    const second = new NinjaAuth();

    assert.strictEqual(second, auth);
    assert.ok(second instanceof NinjaAuth);
});

test("init returns this singleton instance", async () => {
    const { NinjaAuth, auth } = await createClient();

    const initialized = auth.init({
        clientId: "test-client",
        redirectUri: "https://example.com/callback",
        environment: "development"
    });

    assert.strictEqual(initialized, auth);
    assert.ok(initialized instanceof NinjaAuth);
});

test("init rejects a second initialization", async () => {
    const { auth } = await initialize({ platform: "extension" });

    assert.throws(
        () => auth.init({
            clientId: "another-client",
            redirectUri: "https://example.com/another-callback"
        }),
        (error) => error.code === "INITIALIZATION"
    );
});

test("init rejects a missing clientId", async () => {
    const { auth } = await createClient();

    assert.throws(
        () => auth.init({
            clientId: "",
            redirectUri: "https://example.com/callback"
        }),
        (error) => error.code === "CONFIGURATION"
    );
});

test("init rejects a missing redirectUri", async () => {
    const { auth } = await createClient();

    assert.throws(
        () => auth.init({
            clientId: "test-client",
            redirectUri: ""
        }),
        (error) => error.code === "CONFIGURATION"
    );
});

test("init rejects an unsupported platform", async () => {
    const { auth } = await createClient();

    assert.throws(
        () => auth.init({
            clientId: "test-client",
            redirectUri: "https://example.com/callback",
            platform: "mobile"
        }),
        (error) => error.code === "CONFIGURATION"
    );
});

test("init rejects an unsupported environment", async () => {
    const { auth } = await createClient();

    assert.throws(
        () => auth.init({
            clientId: "test-client",
            redirectUri: "https://example.com/callback",
            environment: "staging"
        }),
        (error) => error.code === "CONFIGURATION"
    );
});

test("init defaults the environment to production", async () => {
    const { auth } = await createClient();

    auth.init({
        clientId: "test-client",
        redirectUri: "https://example.com/callback",
        platform: "extension"
    });

    globalThis.fetch = async (url, options) => {
        assert.equal(url, "https://auth.ninjaconnect.io/v1/session");
        assert.equal(options.method, "GET");
        assert.equal(options.credentials, "include");
        return response({
            success: true,
            data: {
                authenticated: false,
                user: null,
                session: null
            }
        });
    };

    await auth.getSession();
});

test("lifecycle methods reject calls before initialization", async () => {
    const { auth } = await createClient();

    await assert.rejects(
        auth.login(),
        (error) => error.code === "INITIALIZATION_FAILED"
    );
    await assert.rejects(
        auth.getSession(),
        (error) => error.code === "INITIALIZATION_FAILED"
    );
    await assert.rejects(
        auth.logout(),
        (error) => error.code === "INITIALIZATION_FAILED"
    );
});

test("web platform initialization and callback helper are supported", async () => {
    const { auth, completeWebAuthCallback } = await initialize({ platform: "web" });

    assert.equal(typeof auth.login, "function");
    assert.equal(typeof completeWebAuthCallback, "function");
});

test("a failed init validation leaves the singleton available for a valid init", async () => {
    const { auth } = await createClient();

    assert.throws(
        () => auth.init({
            clientId: "",
            redirectUri: "https://example.com/callback"
        }),
        (error) => error.code === "CONFIGURATION"
    );

    assert.strictEqual(
        auth.init({
            clientId: "test-client",
            redirectUri: "https://example.com/callback"
        }),
        auth
    );
});

test("platform defaults to web and uses the application session endpoint", async () => {
    const { auth } = await createClient();
    auth.init({
        clientId: "test-client",
        redirectUri: "https://dashboard.example.com/auth/callback"
    });

    let requestedUrl;
    globalThis.fetch = async (url, options) => {
        requestedUrl = url;
        assert.equal(options.method, "GET");
        assert.equal(options.credentials, "include");
        return response({
            success: true,
            data: { authenticated: false, user: null, session: null }
        });
    };

    await auth.getSession();
    assert.equal(requestedUrl, "https://dashboard.example.com/v1/session");
});

// Session lookup contract

test("Web getSession restores the cached user after reload without calling /session", async () => {
    const first = await initialize({ platform: "web" });
    let fetchCalls = 0;
    globalThis.fetch = async () => {
        fetchCalls += 1;
        return response({ success: true, data: AUTHENTICATED_SESSION });
    };

    const initial = await first.auth.getSession();
    assert.deepEqual(initial, AUTHENTICATED_SESSION);
    assert.equal(fetchCalls, 1);

    const cacheKey = "ninja-auth:session-cache:v1:https%3A%2F%2Fexample.com:test-client";
    const cached = JSON.parse(globalThis.localStorage.getItem(cacheKey));
    assert.equal(cached.version, 1);
    assert.equal(cached.session.user.id, USER.id);
    assert.equal(typeof cached.nextRefreshAt, "number");

    const reloaded = await initialize({ platform: "web" });
    globalThis.fetch = async () => {
        fetchCalls += 1;
        throw new Error("/v1/session must not be called for a valid cached session");
    };

    const restored = await reloaded.auth.getSession();
    assert.deepEqual(restored, AUTHENTICATED_SESSION);
    assert.equal(fetchCalls, 1);
});

test("getSession returns an authenticated session and includes cookies", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async (url, options) => {
        assert.equal(url, "http://127.0.0.1:8787/v1/session");
        assert.equal(options.method, "GET");
        assert.equal(options.credentials, "include");

        return response({
            success: true,
            data: AUTHENTICATED_SESSION
        });
    };

    assert.deepEqual(await auth.getSession(), AUTHENTICATED_SESSION);
});

test("getSession accepts a valid anonymous 200 response", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: true,
        data: {
            authenticated: false,
            user: null,
            session: null
        }
    });

    assert.deepEqual(await auth.getSession(), {
        authenticated: false,
        user: null,
        session: null
    });
});

test("concurrent getSession calls share one in-flight request", async () => {
    const { auth } = await initialize({ platform: "extension" });
    let fetchCalls = 0;
    let resolveFetch;

    globalThis.fetch = async () => {
        fetchCalls += 1;
        return new Promise(resolve => {
            resolveFetch = resolve;
        });
    };

    const first = auth.getSession();
    const second = auth.getSession();

    assert.equal(fetchCalls, 1);

    resolveFetch(response({
        success: true,
        data: AUTHENTICATED_SESSION
    }));

    const [firstSession, secondSession] = await Promise.all([first, second]);
    assert.deepEqual(firstSession, AUTHENTICATED_SESSION);
    assert.deepEqual(secondSession, AUTHENTICATED_SESSION);
    assert.equal(fetchCalls, 1);
});

test("Extension lifecycle refreshes a near-expiry session on runtime activity", async () => {
    const { auth } = await initialize({ platform: "extension" });
    let fetchCalls = 0;

    globalThis.fetch = async () => {
        fetchCalls += 1;
        const expiresAt = fetchCalls === 1
            ? new Date(Date.now() + 4 * 60 * 1000).toISOString()
            : new Date(Date.now() + 60 * 60 * 1000).toISOString();

        return response({
            success: true,
            data: {
                authenticated: true,
                user: USER,
                session: {
                    expiresAt,
                    absoluteExpiresAt: AUTHENTICATED_SESSION.session.absoluteExpiresAt
                }
            }
        });
    };

    await auth.getSession();
    assert.equal(fetchCalls, 1);
    assert.equal(
        chromeMock.runtime.messages.at(-1).type,
        "USER_UPDATED"
    );

    chromeMock.runtime.onMessage.dispatch(
        { type: "USER_ACTION" },
        { id: "another-extension" }
    );
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fetchCalls, 1);

    chromeMock.runtime.onMessage.dispatch(
        { type: "USER_ACTION" },
        { id: "test-extension" }
    );
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(fetchCalls, 2);

    // Authentication transitions are handled by their explicit SDK methods.
    chromeMock.runtime.onMessage.dispatch(
        { type: "LOGIN" },
        { id: "test-extension" }
    );
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fetchCalls, 2);
});

test("Extension lifecycle re-observes the session when the runtime resumes", async () => {
    const { auth } = await initialize({ platform: "extension" });
    let fetchCalls = 0;

    globalThis.fetch = async () => {
        fetchCalls += 1;
        return response({
            success: true,
            data: {
                authenticated: false,
                user: null,
                session: null
            }
        });
    };

    chromeMock.runtime.onStartup.dispatch();
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(fetchCalls, 1);
});

test("Web tabs apply a broadcast logout without issuing another logout request", async () => {
    const channels = [];
    class FakeBroadcastChannel {
        constructor(name) { this.name = name; this.listeners = []; channels.push(this); }
        addEventListener(type, listener) { if (type === "message") this.listeners.push(listener); }
        postMessage(data) {
            for (const channel of channels) {
                if (channel !== this && channel.name === this.name) {
                    for (const listener of channel.listeners) listener({ data });
                }
            }
        }
    }
    globalThis.document = { visibilityState: "visible", addEventListener() {} };
    globalThis.window = { lastEvent: null, dispatchEvent(event) { this.lastEvent = event; return true; } };
    globalThis.BroadcastChannel = FakeBroadcastChannel;
    const { auth } = await initialize({ platform: "web" });
    let fetchCalls = 0;
    globalThis.fetch = async () => {
        fetchCalls += 1;
        return response({ success: true, data: AUTHENTICATED_SESSION });
    };
    await auth.getSession();
    const remoteTab = new FakeBroadcastChannel("ninja-auth-session");
    remoteTab.postMessage({ type: "logout" });
    assert.equal(globalThis.window.lastEvent.type, "ninja-auth:sessionchange");
    assert.equal(globalThis.window.lastEvent.detail.authenticated, false);
    assert.equal(fetchCalls, 1);
});

test("Web silent refresh runs on user activity near expiresAt without a timer", async () => {
    const listeners = new Map();
    globalThis.document = {
        visibilityState: "visible",
        addEventListener(type, listener) {
            const registered = listeners.get(type) || [];
            registered.push(listener);
            listeners.set(type, registered);
        },
        emit(type) {
            for (const listener of listeners.get(type) || []) listener({ type });
        }
    };
    globalThis.window = { dispatchEvent() { return true; } };
    globalThis.BroadcastChannel = undefined;
    const { auth } = await initialize({ platform: "web" });
    let calls = 0;
    globalThis.fetch = async () => {
        calls += 1;
        const expiresAt = new Date(Date.now() + (calls === 1 ? 60_000 : 60 * 60_000)).toISOString();
        return response({
            success: true,
            data: {
                authenticated: true,
                user: USER,
                session: {
                    expiresAt,
                    absoluteExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString()
                }
            }
        });
    };
    await auth.getSession();
    assert.equal(calls, 1);
    for (const eventName of ["pointerdown", "keydown", "touchstart", "scroll", "visibilitychange"]) {
        assert.ok(listeners.has(eventName));
    }
    globalThis.document.emit("pointerdown");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls, 2);
    globalThis.document.emit("keydown");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls, 2);
});

test("getSession maps explicit 401 INVALID_SESSION to anonymous", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: false,
        error: { code: "INVALID_SESSION" }
    }, 401);

    assert.deepEqual(await auth.getSession(), {
        authenticated: false,
        user: null,
        session: null
    });
});

test("getSession does not treat USER_NOT_FOUND as anonymous", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: false,
        error: { code: "USER_NOT_FOUND" }
    }, 401);

    await assert.rejects(
        auth.getSession(),
        (error) => error.code === "SESSION_FAILED"
    );
});

test("getSession preserves temporary service failures as errors", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: false,
        error: { code: "SESSION_REFRESH_UNAVAILABLE" }
    }, 503);

    await assert.rejects(
        auth.getSession(),
        (error) => error.code === "SESSION_FAILED"
    );
});

test("getSession classifies network failures", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => {
        throw new TypeError("Network unavailable");
    };

    await assert.rejects(
        auth.getSession(),
        (error) =>
            error.code === "NETWORK" &&
            error.originalError instanceof TypeError
    );
});

test("getSession rejects non-JSON responses", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => new Response("not-json", {
        status: 200
    });

    await assert.rejects(
        auth.getSession(),
        (error) => error.code === "INVALID_RESPONSE"
    );
});

test("getSession rejects malformed authenticated session data", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: true,
        data: {
            authenticated: true,
            user: USER,
            session: { expiresAt: "not-a-date" }
        }
    });

    await assert.rejects(
        auth.getSession(),
        (error) => error.code === "INVALID_RESPONSE"
    );
});

test("getSession rejects a malformed user profile", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: true,
        data: {
            authenticated: true,
            user: { id: 123, email: "bad" },
            session: AUTHENTICATED_SESSION.session
        }
    });

    await assert.rejects(
        auth.getSession(),
        (error) => error.code === "INVALID_RESPONSE"
    );
});

// Logout contract

test("logout confirms current-session logout and includes cookies", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async (url, options) => {
        assert.equal(url, "http://127.0.0.1:8787/v1/logout");
        assert.equal(options.method, "POST");
        assert.equal(options.credentials, "include");

        return response({
            success: true,
            data: { loggedOut: true }
        });
    };

    await assert.doesNotReject(auth.logout());
});

test("logout rejects an unconfirmed server response", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: false,
        error: { code: "LOGOUT_FAILED" }
    }, 500);

    await assert.rejects(
        auth.logout(),
        (error) => error.code === "LOGOUT_FAILED"
    );
});

test("logout rejects a success envelope without loggedOut confirmation", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: true,
        data: { loggedOut: false }
    });

    await assert.rejects(
        auth.logout(),
        (error) => error.code === "INVALID_RESPONSE"
    );
});

test("logout classifies network failures", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => {
        throw new TypeError("Network unavailable");
    };

    await assert.rejects(
        auth.logout(),
        (error) =>
            error.code === "NETWORK" &&
            error.originalError instanceof TypeError
    );
});

test("logout rejects non-JSON responses", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => new Response("not-json", {
        status: 200
    });

    await assert.rejects(
        auth.logout(),
        (error) => error.code === "INVALID_RESPONSE"
    );
});

test("Web session lookup and logout use the application API origin", async () => {
    const { auth } = await initialize({
        platform: "web",
        redirectUri: "https://api.example.com/v1/auth/callback"
    });
    const requests = [];

    globalThis.fetch = async (url, options) => {
        requests.push({ url, options });
        if (url === "https://api.example.com/v1/session") {
            return response({ success: true, data: AUTHENTICATED_SESSION });
        }
        if (url === "https://api.example.com/v1/logout") {
            return response({ success: true, data: { loggedOut: true } });
        }
        assert.fail("Unexpected Web session request: " + url);
    };

    assert.deepEqual(await auth.getSession(), AUTHENTICATED_SESSION);
    await auth.logout();

    assert.deepEqual(requests.map(({ url }) => url), [
        "https://api.example.com/v1/session",
        "https://api.example.com/v1/logout"
    ]);
    assert.ok(requests.every(({ options }) => options.credentials === "include"));
    assert.equal(requests[1].options.method, "POST");
});

// Authorization Code + PKCE flow

test("login completes PKCE authorization and exchanges the code", async () => {
    const { auth } = await initialize({ platform: "extension" });

    let capturedAuthorizationUrl;

    chromeMock.identity.launchWebAuthFlow = async ({ url }) => {
        capturedAuthorizationUrl = new URL(url);
        const callbackUrl = new URL(
            capturedAuthorizationUrl.searchParams.get("redirect_uri")
        );

        callbackUrl.searchParams.set("code", "authorization-code");
        callbackUrl.searchParams.set(
            "state",
            capturedAuthorizationUrl.searchParams.get("state")
        );

        return callbackUrl.toString();
    };

    globalThis.fetch = async (url, options) => {
        assert.equal(url, "http://127.0.0.1:8787/v1/exchange");
        assert.equal(options.method, "POST");
        assert.equal(options.credentials, "include");
        assert.equal(options.headers["Content-Type"], "application/json");

        const body = JSON.parse(options.body);

        assert.equal(body.code, "authorization-code");
        assert.equal(body.client_id, "test-client");
        assert.equal(body.redirect_uri, "https://example.com/callback");
        assert.equal(
            body.state,
            capturedAuthorizationUrl.searchParams.get("state")
        );
        assert.match(body.state, /^[0-9a-f-]{36}$/i);
        assert.match(body.code_verifier, /^[A-Za-z0-9_-]{43}$/);
        assert.equal(
            capturedAuthorizationUrl.searchParams.get("code_challenge_method"),
            "S256"
        );
        assert.ok(capturedAuthorizationUrl.searchParams.get("code_challenge"));
        assert.equal(
            capturedAuthorizationUrl.searchParams.get("client_id"),
            "test-client"
        );
        assert.equal(
            capturedAuthorizationUrl.searchParams.get("scope"),
            "openid profile email offline_access"
        );

        return response({
            success: true,
            data: { user: USER }
        });
    };

    assert.deepEqual(await auth.login(), USER);
    assert.equal(chromeMock.transactions.size, 0);
});

test("login rejects a callback with mismatched state and clears the transaction", async () => {
    const { auth } = await initialize({ platform: "extension" });

    chromeMock.identity.launchWebAuthFlow = async ({ url }) => {
        const authorizationUrl = new URL(url);
        const callbackUrl = new URL(
            authorizationUrl.searchParams.get("redirect_uri")
        );

        callbackUrl.searchParams.set("code", "authorization-code");
        callbackUrl.searchParams.set("state", "attacker-controlled-state");

        return callbackUrl.toString();
    };

    globalThis.fetch = async () => {
        assert.fail("Exchange must not run after a state mismatch");
    };

    await assert.rejects(
        auth.login(),
        (error) => error.code === "STATE_MISMATCH"
    );
    assert.equal(chromeMock.transactions.size, 0);
});

test("login maps OAuth access_denied to OAUTH_DENIED and clears the transaction", async () => {
    const { auth } = await initialize({ platform: "extension" });

    chromeMock.identity.launchWebAuthFlow = async ({ url }) => {
        const authorizationUrl = new URL(url);
        const callbackUrl = new URL(
            authorizationUrl.searchParams.get("redirect_uri")
        );

        callbackUrl.searchParams.set("error", "access_denied");
        callbackUrl.searchParams.set(
            "state",
            authorizationUrl.searchParams.get("state")
        );

        return callbackUrl.toString();
    };

    await assert.rejects(
        auth.login(),
        (error) => error.code === "OAUTH_DENIED"
    );
    assert.equal(chromeMock.transactions.size, 0);
});

test("login classifies authorization launcher failures", async () => {
    const { auth } = await initialize({ platform: "extension" });

    chromeMock.identity.launchWebAuthFlow = async () => {
        throw new Error("User closed the authorization window");
    };

    await assert.rejects(
        auth.login(),
        (error) => error.code === "AUTHORIZATION_FAILED"
    );
    assert.equal(chromeMock.transactions.size, 0);
});

test("login rejects failed code exchange and still clears the transaction", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: false,
        error: { code: "INVALID_GRANT" }
    }, 400);

    await assert.rejects(
        auth.login(),
        (error) => error.code === "EXCHANGE_FAILED"
    );
    assert.equal(chromeMock.transactions.size, 0);
});

test("login classifies exchange network failures and clears the transaction", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => {
        throw new TypeError("Network unavailable");
    };

    await assert.rejects(
        auth.login(),
        (error) =>
            error.code === "NETWORK" &&
            error.originalError instanceof TypeError
    );
    assert.equal(chromeMock.transactions.size, 0);
});

test("login preserves the primary exchange error when transaction cleanup also fails", async () => {
    const { auth } = await initialize({ platform: "extension" });

    chromeMock.storage.session.remove = async () => {
        throw new Error("Storage cleanup unavailable");
    };

    globalThis.fetch = async () => response({
        success: false,
        error: { code: "INVALID_GRANT" }
    }, 400);

    await assert.rejects(
        auth.login(),
        (error) => error.code === "EXCHANGE_FAILED"
    );
});

test("login reports transaction cleanup failure after a successful exchange", async () => {
    const { auth } = await initialize({ platform: "extension" });

    chromeMock.storage.session.remove = async () => {
        throw new Error("Storage cleanup unavailable");
    };

    globalThis.fetch = async () => response({
        success: true,
        data: { user: USER }
    });

    await assert.rejects(
        auth.login(),
        (error) =>
            error.code === "TRANSACTION_CLEANUP_FAILED" &&
            error.originalError?.message === "Storage cleanup unavailable"
    );
});

test("login rejects an exchange response with an invalid user profile", async () => {
    const { auth } = await initialize({ platform: "extension" });

    globalThis.fetch = async () => response({
        success: true,
        data: {
            user: {
                id: 123,
                email: "not-a-valid-profile"
            }
        }
    });

    await assert.rejects(
        auth.login(),
        (error) => error.code === "INVALID_RESPONSE"
    );
    assert.equal(chromeMock.transactions.size, 0);
});

// End-to-end SDK lifecycle using mocked Chrome and Worker boundaries

test("login, live session lookup, and logout complete in sequence", async () => {
    const { auth } = await initialize({ platform: "extension" });
    const requests = [];

    globalThis.fetch = async (url, options) => {
        requests.push({ url, options });

        if (url.endsWith("/exchange")) {
            return response({
                success: true,
                data: { user: USER }
            });
        }

        if (url.endsWith("/session")) {
            return response({
                success: true,
                data: AUTHENTICATED_SESSION
            });
        }

        if (url.endsWith("/logout")) {
            return response({
                success: true,
                data: { loggedOut: true }
            });
        }

        assert.fail("Unexpected SDK request: " + url);
    };

    assert.deepEqual(await auth.login(), USER);
    assert.deepEqual(await auth.getSession(), AUTHENTICATED_SESSION);
    await auth.logout();

    assert.deepEqual(
        requests.map((request) => new URL(request.url).pathname),
        ["/v1/exchange", "/v1/session", "/v1/logout"]
    );
    assert.ok(requests.every(
        (request) => request.options.credentials === "include"
    ));
    assert.equal(chromeMock.transactions.size, 0);
});


function brokerAuthorizationUrl(state) {
    const url = new URL("https://auth.ninjaconnect.io/oauth2/authorize");
    url.searchParams.set("client_id", "shared-authgear-client");
    url.searchParams.set("redirect_uri", "https://auth.ninjaconnect.io/v1/callback");
    url.searchParams.set("state", state);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid profile email offline_access");
    url.searchParams.set("code_challenge", "test-challenge");
    url.searchParams.set("code_challenge_method", "S256");
    return url.toString();
}

function createWebWindowMock(options = {}) {
    const listeners = new Set();
    let lastAuthorizationUrl;
    let lastRedirectedUrl;
    const values = new Map();
    let openCount = 0;

    const windowMock = {
        location: {
            origin: "https://example.com",
            href: "https://example.com/",
            assign(url) {
                lastRedirectedUrl = url;
            }
        },
        sessionStorage: {
            setItem(key, value) { values.set(key, value); },
            getItem(key) { return values.get(key) ?? null; },
            removeItem(key) { values.delete(key); }
        },
        open() {
            openCount += 1;
            return options.blockPopup ? null : popup;
        },
        addEventListener(type, listener) {
            if (type === "message") listeners.add(listener);
        },
        removeEventListener(type, listener) {
            if (type === "message") listeners.delete(listener);
        },
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis)
    };

    const popup = {
        closed: false,
        location: {
            replace(url) {
                lastAuthorizationUrl = url;
                const authorizationUrl = new URL(url);
                const state = options.stateTransform
                    ? options.stateTransform(authorizationUrl.searchParams.get("state"))
                    : authorizationUrl.searchParams.get("state");

                queueMicrotask(() => {
                    for (const listener of listeners) {
                        listener({
                            source: popup,
                            origin: windowMock.location.origin,
                            data: {
                                type: "NINJA_AUTH_WEB_CALLBACK",
                                state,
                                success: options.callbackError ? false : true,
                                ...(options.callbackError ? { error: options.callbackError } : {})
                            }
                        });
                    }
                });
            }
        },
        close() { popup.closed = true; }
    };

    return {
        window: windowMock,
        popup,
        values,
        get openCount() { return openCount; },
        get authorizationUrl() { return lastAuthorizationUrl; },
        get redirectedUrl() { return lastRedirectedUrl; }
    };
}

test("web login opens a popup synchronously and completes through the backend callback", async () => {
    const { auth } = await initialize({
        platform: "web",
        redirectUri: "https://api.example.com/v1/auth/callback"
    });
    const browser = createWebWindowMock();
    globalThis.window = browser.window;

    const requests = [];
    globalThis.fetch = async (url, options) => {
        requests.push({ url, options });
        if (url === "http://127.0.0.1:8787/v1/state") {
            const body = JSON.parse(options.body);
            assert.equal(options.method, "POST");
            assert.equal(options.credentials, "omit");
            assert.equal(body.client_id, "test-client");
            assert.equal(body.redirect_uri, "https://api.example.com/v1/auth/callback");
            assert.equal(body.scope, "openid profile email offline_access");
            assert.match(body.state, /^[0-9a-f-]{36}$/i);
            assert.match(body.code_verifier, /^[A-Za-z0-9_-]{43}$/);
            return response({
                success: true,
                data: {
                    clientId: "test-client",
                    authorizationUrl: brokerAuthorizationUrl(body.state),
                    expiresAt: Date.now() + 300000
                }
            });
        }
        if (url === "https://api.example.com/v1/session") {
            assert.equal(options.method, "GET");
            assert.equal(options.credentials, "include");
            return response({ success: true, data: AUTHENTICATED_SESSION });
        }
        assert.fail("Unexpected SDK request: " + url);
    };

    const loginPromise = auth.login();
    assert.equal(browser.openCount, 1);
    assert.deepEqual(await loginPromise, USER);
    assert.deepEqual(requests.map((item) => item.url), [
        "http://127.0.0.1:8787/v1/state",
        "https://api.example.com/v1/session"
    ]);
    const launchedUrl = new URL(browser.authorizationUrl);
    assert.equal(launchedUrl.origin, "https://auth.ninjaconnect.io");
    assert.equal(launchedUrl.pathname, "/oauth2/authorize");
    assert.equal(launchedUrl.searchParams.get("client_id"), "shared-authgear-client");
    assert.equal(launchedUrl.searchParams.get("redirect_uri"), "https://auth.ninjaconnect.io/v1/callback");
    assert.equal(browser.popup.closed, true);
    assert.equal(browser.values.size, 0);
});

test("Web initialization rejects a missing clientId before registering a transaction", async () => {
    const { auth } = await createClient();
    assert.throws(
        () => auth.init({
            clientId: "",
            platform: "web",
            redirectUri: "https://api.example.com/v1/auth/callback"
        }),
        (error) => error.code === "CONFIGURATION"
    );
});

test("web login rejects callback state mismatch after registering the server transaction", async () => {
    const { auth } = await initialize({
        platform: "web",
        redirectUri: "https://api.example.com/v1/auth/callback"
    });
    const browser = createWebWindowMock({
        stateTransform: () => "attacker-controlled-state"
    });
    globalThis.window = browser.window;
    let stateRequests = 0;

    globalThis.fetch = async (url, options) => {
        stateRequests += 1;
        assert.equal(url, "http://127.0.0.1:8787/v1/state");
        const body = JSON.parse(options.body);
        return response({
            success: true,
            data: {
                clientId: "test-client",
                authorizationUrl: brokerAuthorizationUrl(body.state)
            }
        });
    };

    await assert.rejects(
        auth.login(),
        (error) => error.code === "STATE_MISMATCH"
    );

    assert.equal(stateRequests, 1);
    assert.equal(browser.popup.closed, true);
    assert.equal(browser.values.size, 0);
});

test("web login reports a blocked popup", async () => {
    const { auth } = await initialize({ platform: "web" });
    const browser = createWebWindowMock({ blockPopup: true });
    globalThis.window = browser.window;

    await assert.rejects(
        auth.login(),
        (error) => error.code === "AUTHORIZATION_FAILED"
    );

    assert.equal(browser.openCount, 1);
    assert.equal(browser.values.size, 0);
});

test("web callback bridge posts only state and outcome, never code or tokens", async () => {
    const { completeWebAuthCallback } = await createClient();
    let postedMessage;
    let targetOrigin;
    let replacedUrl;
    let closed = false;

    globalThis.window = {
        location: {
            origin: "https://example.com",
            href: "https://example.com/auth-callback.html?state=123e4567-e89b-12d3-a456-426614174000&result=success&code=must-not-be-forwarded"
        },
        history: {
            replaceState(_state, _title, url) {
                replacedUrl = url;
            }
        },
        opener: {
            postMessage(message, origin) {
                postedMessage = message;
                targetOrigin = origin;
            }
        },
        close() {
            closed = true;
        }
    };

    completeWebAuthCallback();

    assert.deepEqual(postedMessage, {
        type: "NINJA_AUTH_WEB_CALLBACK",
        state: "123e4567-e89b-12d3-a456-426614174000",
        success: true
    });
    assert.equal(targetOrigin, "https://example.com");
    for (const key of ["code", "state", "result", "error"]) {
        assert.equal(new URL(replacedUrl).searchParams.has(key), false);
    }
    assert.equal(closed, true);
});

test("web callback bridge forwards a generic error without forwarding provider details", async () => {
    const { completeWebAuthCallback } = await createClient();
    let postedMessage;

    globalThis.window = {
        location: {
            origin: "https://example.com",
            href: "https://example.com/auth-callback.html?state=123e4567-e89b-12d3-a456-426614174000&result=error&error=access_denied"
        },
        history: {
            replaceState() {}
        },
        opener: {
            postMessage(message) {
                postedMessage = message;
            }
        },
        close() {}
    };

    completeWebAuthCallback();

    assert.deepEqual(postedMessage, {
        type: "NINJA_AUTH_WEB_CALLBACK",
        state: "123e4567-e89b-12d3-a456-426614174000",
        error: "access_denied"
    });
});


// Mobile Web authorization: same-tab navigation to the broker-provided URL.
test("mobile Web login navigates the current tab to Ninja Connect without opening a popup", async () => {
    const { auth } = await initialize({
        platform: "web",
        redirectUri: "https://api.example.com/v1/auth/callback"
    });
    const browser = createWebWindowMock();
    globalThis.window = browser.window;
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
            userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
            platform: "iPhone",
            maxTouchPoints: 5
        }
    });

    let stateRequest;
    globalThis.fetch = async (url, options) => {
        assert.equal(url, "http://127.0.0.1:8787/v1/state");
        assert.equal(options.method, "POST");
        assert.equal(options.credentials, "omit");
        stateRequest = JSON.parse(options.body);
        return response({
            success: true,
            data: {
                clientId: "test-client",
                authorizationUrl: brokerAuthorizationUrl(stateRequest.state)
            }
        });
    };

    let loginSettled = false;
    const loginPromise = auth.login();
    loginPromise.then(
        () => { loginSettled = true; },
        () => { loginSettled = true; }
    );

    for (let attempt = 0; attempt < 50 && !browser.redirectedUrl; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }

    assert.ok(browser.redirectedUrl, "same-tab navigation should be requested");
    assert.equal(browser.openCount, 0, "mobile login must not open a popup");
    assert.match(stateRequest.state, /^[0-9a-f-]{36}$/i);
    assert.match(stateRequest.code_verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(stateRequest.redirect_uri, "https://api.example.com/v1/auth/callback");

    const authorizationUrl = new URL(browser.redirectedUrl);
    assert.equal(authorizationUrl.origin, "https://auth.ninjaconnect.io");
    assert.equal(authorizationUrl.pathname, "/oauth2/authorize");
    assert.equal(authorizationUrl.searchParams.get("state"), stateRequest.state);
    assert.equal(authorizationUrl.searchParams.get("redirect_uri"), "https://auth.ninjaconnect.io/v1/callback");

    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(loginSettled, false, "the old document's login promise must remain pending during navigation");
});

test("iPadOS Safari in desktop mode selects same-tab authorization", async () => {
    const { auth } = await initialize({
        platform: "web",
        redirectUri: "https://api.example.com/v1/auth/callback"
    });
    const browser = createWebWindowMock();
    globalThis.window = browser.window;
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
            userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
            platform: "MacIntel",
            maxTouchPoints: 5
        }
    });

    globalThis.fetch = async (_url, options) => {
        const body = JSON.parse(options.body);
        return response({
            success: true,
            data: {
                clientId: "test-client",
                authorizationUrl: brokerAuthorizationUrl(body.state)
            }
        });
    };

    const loginPromise = auth.login();
    loginPromise.catch(() => {});
    for (let attempt = 0; attempt < 50 && !browser.redirectedUrl; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }

    assert.ok(browser.redirectedUrl, "iPadOS desktop-mode Safari should use same-tab navigation");
    assert.equal(browser.openCount, 0);
});

test("Android Chrome selects same-tab authorization", async () => {
    const { auth } = await initialize({
        platform: "web",
        redirectUri: "https://api.example.com/v1/auth/callback"
    });
    const browser = createWebWindowMock();
    globalThis.window = browser.window;
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
            userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
            platform: "Linux armv8l",
            maxTouchPoints: 5
        }
    });

    globalThis.fetch = async (_url, options) => {
        const body = JSON.parse(options.body);
        return response({
            success: true,
            data: {
                clientId: "test-client",
                authorizationUrl: brokerAuthorizationUrl(body.state)
            }
        });
    };

    const loginPromise = auth.login();
    loginPromise.catch(() => {});
    for (let attempt = 0; attempt < 50 && !browser.redirectedUrl; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }

    assert.ok(browser.redirectedUrl, "Android Chrome should navigate in the current tab");
    assert.equal(browser.openCount, 0);
});

test("mobile callback bridge without an opener scrubs callback parameters and returns to the app origin", async () => {
    const { completeWebAuthCallback } = await createClient();
    let scrubbedUrl;
    let returnedUrl;

    globalThis.window = {
        location: {
            origin: "https://example.com",
            href: "https://example.com/auth-callback.html?state=123e4567-e89b-12d3-a456-426614174000&result=success&code=must-not-survive",
            replace(url) {
                returnedUrl = url;
            }
        },
        history: {
            replaceState(_state, _title, url) {
                scrubbedUrl = url;
            }
        },
        opener: null,
        close() {
            assert.fail("same-tab callback must not try to close a popup");
        }
    };

    completeWebAuthCallback();

    assert.equal(returnedUrl, "https://example.com");
    const cleaned = new URL(scrubbedUrl);
    for (const key of ["state", "result", "error", "code", "code_verifier", "access_token", "refresh_token"]) {
        assert.equal(cleaned.searchParams.has(key), false);
    }
});
