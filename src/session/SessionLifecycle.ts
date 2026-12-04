import type { NinjaSession } from "../types/types";

export interface SessionLifecycleHandlers {
    /** Called after meaningful activity in the current platform context. */
    onActivity(): void;
    /** Called when the platform context resumes and should re-observe its session. */
    onResume(): void;
    /** Called when another context confirms that the session was logged out. */
    onRemoteLogout(): void;
}

/**
 * Platform boundary for session lifecycle events.
 *
 * Implementations observe platform events only. Session validity, refresh
 * thresholds, request de-duplication and backend refresh behavior stay in
 * NinjaAuth and the relevant server.
 */
export interface SessionLifecycle {
    install(handlers: SessionLifecycleHandlers): void;
    notifySessionChange(session: NinjaSession): void;
    notifyLogout(): void;
    dispose(): void;
}
