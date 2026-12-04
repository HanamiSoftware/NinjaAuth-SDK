import type { SessionLifecycle } from "./SessionLifecycle";
import { ExtensionSessionLifecycle } from "./ExtensionSessionLifecycle";
import { WebSessionLifecycle } from "./WebSessionLifecycle";

export function createSessionLifecycle(
    platform: "web" | "extension"
): SessionLifecycle {
    return platform === "web"
        ? new WebSessionLifecycle()
        : new ExtensionSessionLifecycle();
}
