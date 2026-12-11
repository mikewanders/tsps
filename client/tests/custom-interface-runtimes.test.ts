import assert from "node:assert/strict";

import { setCustomInterface } from "../common/gamemode/GamemodeContentStore";
import { CustomInterfaceRuntimes } from "../widgets/custom/CustomInterfaceRuntimes";

// A list panel in a side tab (the Mounts panel in the Magic tab) and a list modal (Teleports)
// are open at once: each keeps driving its own list.
const PANEL = 30190;
const MODAL = 30191;
const widgets = new Map<number, any>();
function declare(groupId: number, focusOnOpen: boolean) {
    const uid = (component: number) => (groupId << 16) | component;
    setCustomInterface({
        groupId,
        widgets: [{ uid: uid(0), parentUid: -1 }],
        search: { inputComponent: 1, dataComponent: 2, focusOnOpen, placeholder: "", textTemplate: "%s", caret: "|" },
        list: { viewComponent: 3, slotCount: 2, columns: 1, rowHeight: 20, iconStart: 10, backgroundStart: 30,
            itemLabel: "%name", textOnly: true, clickable: true },
    });
    for (const component of [1, 2, 3, 10, 11, 30, 31]) {
        widgets.set(uid(component), { uid: uid(component), width: 200, height: 40, scrollY: 0, text: "" });
    }
    return uid;
}
const panel = declare(PANEL, false);
const modal = declare(MODAL, true);
const open = new Set<number>();
const runtimes = new CustomInterfaceRuntimes({
    widgetManager: {
        getWidgetByUid: (id: number) => widgets.get(id),
        isEffectivelyHidden: () => false,
        getInterfaceParentContainerUid: (groupId: number) => (open.has(groupId) ? (161 << 16) | 82 : undefined),
        invalidateWidgetRender: () => {},
        invalidateWidget: () => {},
        invalidateScroll: () => {},
    } as any,
    getCacheSystem: () => undefined,
    runWidgetScopedClientScript: () => {},
    fetchContent: async () => ({}),
    sendWidgetAction: () => {},
});
const rows = (...names: string[]) => JSON.stringify(names.map((name, index) => ({ id: index + 1, name })));
const shown = (uid: (component: number) => number) => [10, 11].map((component) => widgets.get(uid(component)).text);

open.add(PANEL);
runtimes.onInterfaceOpened(PANEL);
runtimes.handleSetText(panel(2), rows("Green dragon", "Vorkath"));
assert.deepEqual(shown(panel), ["Green dragon", "Vorkath"]);

open.add(MODAL);
assert.equal(runtimes.onInterfaceOpened(MODAL), true);
runtimes.handleSetText(modal(2), rows("Varrock", "Lumbridge"));
assert.deepEqual(shown(modal), ["Varrock", "Lumbridge"]);
assert.equal(runtimes.isSearchFocused(), true, "the modal's search takes the keys");

// The panel is still driven while the modal is open: new rows, and its rows' ids for clicks.
runtimes.handleSetText(panel(2), rows("Black dragon", "Green dragon"));
assert.deepEqual(shown(panel), ["Black dragon", "Green dragon"]);
assert.equal(runtimes.rowIdAt(PANEL, 11), 2);
assert.equal(runtimes.rowIdAt(MODAL, 10), 1);

open.delete(MODAL);
runtimes.onInterfaceClosed(MODAL);
runtimes.handleSetText(panel(2), rows("Vorkath"));
assert.deepEqual(shown(panel), ["Vorkath", ""], "after the modal closes too");
assert.equal(runtimes.rowIdAt(PANEL, 10), 1);
assert.equal(runtimes.isSearchFocused(), false);

// A click on the panel's search box focuses it; a click elsewhere blurs it.
assert.equal(runtimes.handleWidgetClick(PANEL, 1), true);
assert.equal(runtimes.isSearchFocused(), true);
runtimes.handleWidgetClick(PANEL, 3);
assert.equal(runtimes.isSearchFocused(), false);

// A group nobody declared is not driven.
assert.equal(runtimes.onInterfaceOpened(161), false);

runtimes.onInterfaceClosed(PANEL);
console.log("custom-interface-runtimes.test.ts: all tests passed");
