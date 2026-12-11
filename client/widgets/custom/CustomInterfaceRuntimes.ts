import { CustomInterfaceRuntime, type CustomInterfaceRuntimeDeps } from "./CustomInterfaceRuntime";

/**
 * One CustomInterfaceRuntime per open server-declared interface. A runtime drives a single
 * declaration, so with one shared runtime a side-tab panel (the Mounts list in the Magic tab)
 * stopped being driven - its rows went stale or blank, its search and row ops went to the wrong
 * group - as soon as a modal (Teleports, Commands) opened. Each group now keeps its own state,
 * including what it parks across a root change.
 */
export class CustomInterfaceRuntimes {
    private readonly runtimes = new Map<number, CustomInterfaceRuntime>();
    /** The group whose row rowIdAt last resolved: handleRowOp follows it and has no group of its own. */
    private rowGroup = -1;

    constructor(private readonly deps: CustomInterfaceRuntimeDeps) {}

    private runtime(groupId: number): CustomInterfaceRuntime {
        let runtime = this.runtimes.get(groupId | 0);
        if (!runtime) {
            runtime = new CustomInterfaceRuntime(this.deps);
            this.runtimes.set(groupId | 0, runtime);
        }
        return runtime;
    }

    /** The runtime of the group a component uid belongs to, if it was ever opened. */
    private owner(uid: number): CustomInterfaceRuntime | undefined {
        return this.runtimes.get((uid >>> 16) & 0xffff);
    }

    isSearchFocused(): boolean {
        for (const runtime of this.runtimes.values()) if (runtime.isSearchFocused()) return true;
        return false;
    }

    onInterfaceOpened(groupId: number, remount = false): boolean {
        const runtime = this.runtime(groupId);
        const declared = runtime.onInterfaceOpened(groupId, remount);
        if (!declared) {
            this.runtimes.delete(groupId | 0);
            return false;
        }
        // One search box takes the keys: a newly focused one blurs the rest.
        if (runtime.isSearchFocused()) this.blurExcept(runtime);
        return true;
    }

    onInterfaceClosed(groupId: number): void {
        this.runtimes.get(groupId | 0)?.onInterfaceClosed(groupId);
    }

    resetSession(): void {
        for (const runtime of this.runtimes.values()) runtime.resetSession();
        this.runtimes.clear();
        this.rowGroup = -1;
    }

    handleSetText(uid: number, text: string): boolean {
        return this.owner(uid)?.handleSetText(uid, text) ?? false;
    }

    handleSetHidden(uid: number, hidden: boolean): boolean {
        return this.owner(uid)?.handleSetHidden(uid, hidden) ?? false;
    }

    rowIdAt(groupId: number, childId: number): number | null | undefined {
        const rowId = this.runtimes.get(groupId | 0)?.rowIdAt(groupId, childId);
        if (rowId !== undefined) this.rowGroup = groupId | 0;
        return rowId;
    }

    handleRowOp(rowId: number, opId: number): void {
        this.runtimes.get(this.rowGroup)?.handleRowOp(rowId, opId);
    }

    handleWidgetOp(groupId: number, childId: number): void {
        this.runtimes.get(groupId | 0)?.handleWidgetOp(groupId, childId);
    }

    /** Every runtime sees the press: the clicked group acts on it, the others lose search focus. */
    handleWidgetClick(groupId: number, childId: number, opId?: number): boolean {
        let handled = false;
        for (const runtime of this.runtimes.values()) {
            if (runtime.handleWidgetClick(groupId, childId, opId)) handled = true;
        }
        return handled;
    }

    handleWidgetFocus(groupId: number, childId: number): boolean {
        let focused = false;
        for (const runtime of this.runtimes.values()) {
            if (runtime.handleWidgetFocus(groupId, childId)) focused = true;
        }
        return focused;
    }

    handleSearchKeyEvents(keyEvents: Array<{ keyTyped: number; keyPressed: number }>): boolean {
        for (const runtime of this.runtimes.values()) {
            if (runtime.isSearchFocused() && runtime.handleSearchKeyEvents(keyEvents)) return true;
        }
        return false;
    }

    handleHotkey(event: KeyboardEvent): boolean {
        for (const runtime of this.runtimes.values()) if (runtime.handleHotkey(event)) return true;
        return false;
    }

    tick(): void {
        for (const runtime of this.runtimes.values()) runtime.tick();
    }

    private blurExcept(keep: CustomInterfaceRuntime): void {
        // A press on no component is never a focus click, so it only blurs.
        for (const runtime of this.runtimes.values()) if (runtime !== keep) runtime.handleWidgetFocus(-1, -1);
    }
}
