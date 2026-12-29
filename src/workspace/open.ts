/** Node.js から workspace を開く入口。配列セットの有無は `ProfileWorkspaceStore` が見分ける。 */

import { webcrypto } from "node:crypto";
import { NodeWorkspaceStore } from "./node.ts";
import { ProfileWorkspaceStore } from "./profile-store.ts";
import type { WorkspaceFileStore } from "./types.ts";

export function openWorkspace(root: string): WorkspaceFileStore {
  return new ProfileWorkspaceStore(new NodeWorkspaceStore(root), webcrypto);
}
