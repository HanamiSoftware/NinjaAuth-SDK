import type {
    SessionLifecycle,
    SessionLifecycleHandlers
} from "./SessionLifecycle";

export class ExtensionSessionLifecycle implements SessionLifecycle {
    private handlers: SessionLifecycleHandlers | null = null;

    private readonly onRuntimeMessage = (
        message: unknown,
        sender: chrome.runtime.MessageSender
    ): void => {
        if (
            sender.id &&
            typeof chrome !== "undefined" &&
            sender.id !== chrome.runtime.id
        ) {
            return;
        }

        if (
            typeof message === "object" &&
            message !== null &&
            "type" in message &&
            (message.type === "LOGIN" || message.type === "LOGOUT")
        ) {
            return;
        }

        this.handlers?.onActivity();
    };

    private readonly onRuntimeResume = (): void => {
        this.handlers?.onResume();
    };

    public install(handlers: SessionLifecycleHandlers): void {
        if (this.handlers || typeof chrome === "undefined" || !chrome.runtime) return;
        this.handlers = handlers;

        chrome.runtime.onMessage.addListener(this.onRuntimeMessage);
        chrome.runtime.onStartup.addListener(this.onRuntimeResume);
        chrome.runtime.onInstalled.addListener(this.onRuntimeResume);
    }

    /** The Extension background context is the session authority for its UI clients. */
    public notifyLogout(): void {
        // Cross-context UI notification is owned by the Extension background
        // integration, which already broadcasts its confirmed session state.
    }

    public dispose(): void {
        if (typeof chrome !== "undefined" && chrome.runtime) {
            chrome.runtime.onMessage.removeListener(this.onRuntimeMessage);
            chrome.runtime.onStartup.removeListener(this.onRuntimeResume);
            chrome.runtime.onInstalled.removeListener(this.onRuntimeResume);
        }
        this.handlers = null;
    }
}
