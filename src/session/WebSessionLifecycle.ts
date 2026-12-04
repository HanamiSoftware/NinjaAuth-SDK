import type {
    SessionLifecycle,
    SessionLifecycleHandlers
} from "./SessionLifecycle";

const CHANNEL_NAME = "ninja-auth-session";

export class WebSessionLifecycle implements SessionLifecycle {
    private handlers: SessionLifecycleHandlers | null = null;
    private channel: BroadcastChannel | null = null;

    private readonly onActivity = (): void => {
        this.handlers?.onActivity();
    };

    private readonly onVisibilityChange = (): void => {
        if (typeof document !== "undefined" && document.visibilityState === "visible") {
            this.handlers?.onActivity();
        }
    };

    private readonly onChannelMessage = (event: MessageEvent): void => {
        if (event.data?.type === "logout") {
            this.handlers?.onRemoteLogout();
        }
    };

    public install(handlers: SessionLifecycleHandlers): void {
        if (this.handlers) return;
        this.handlers = handlers;

        if (typeof document !== "undefined") {
            document.addEventListener("pointerdown", this.onActivity, { passive: true });
            document.addEventListener("keydown", this.onActivity, { passive: true });
            document.addEventListener("touchstart", this.onActivity, { passive: true });
            document.addEventListener("scroll", this.onActivity, { passive: true });
            document.addEventListener("visibilitychange", this.onVisibilityChange);
        }

        if (typeof window !== "undefined" && typeof BroadcastChannel !== "undefined") {
            this.channel = new BroadcastChannel(CHANNEL_NAME);
            this.channel.addEventListener("message", this.onChannelMessage);
        }
    }

    public notifySessionChange(_session: import("../types/types").NinjaSession): void {
        // NinjaAuth dispatches the Web DOM session-change event itself.
    }

    public notifyLogout(): void {
        this.channel?.postMessage({ type: "logout" });
    }

    public dispose(): void {
        if (typeof document !== "undefined") {
            document.removeEventListener("pointerdown", this.onActivity);
            document.removeEventListener("keydown", this.onActivity);
            document.removeEventListener("touchstart", this.onActivity);
            document.removeEventListener("scroll", this.onActivity);
            document.removeEventListener("visibilitychange", this.onVisibilityChange);
        }

        this.channel?.removeEventListener("message", this.onChannelMessage);
        this.channel?.close();
        this.channel = null;
        this.handlers = null;
    }
}
