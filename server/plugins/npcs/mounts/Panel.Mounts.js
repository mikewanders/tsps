/**
 * The Mounts panel: shown in the Magic tab in place of the spellbook (as live shows Monster
 * Examine's stats there), opened with ::mounts or the Magic tab button's "Mounts" option (the
 * client's Mount plugin adds it). A searchable list of the creatures the player can ride, green
 * once unlocked and red until then, as the quest list colours quests; right-click "Mount" rides
 * one. "Land" climbs off and "Back" brings the spellbook back.
 *
 * Custom content (OSRS has no mounts): a server-defined interface (docs/agents/interfaces.md).
 */
const { FLAG_OP1, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");

const GROUP_ID = 30140;
/** toplevel_sidebutton_switch's index for the Magic tab. */
const MAGIC_SIDE_BUTTON = 6;
/** The Magic tab's slot (PacketSender.sendTabInterface's tab id for the spellbook). */
const MAGIC_TAB = 6;
// Rows are a recycled pool: enough for the tallest side panel a resizable frame gives.
const ROW_COUNT = 40;
const ROW_HEIGHT = 16;
const COMPONENT = {
  ROOT: 0, TITLE: 1, STATUS: 2, SEARCH_BOX: 3, SEARCH_INPUT: 4, DATA: 5, LIST_VIEW: 6, LIST_SCROLLBAR: 7,
  BACK_BUTTON: 8, BACK_LABEL: 9, LAND_BUTTON: 10, LAND_LABEL: 11,
  ROW_BACKGROUND_START: 20, ROW_LABEL_START: 20 + ROW_COUNT, ROW_TEXT_START: 20 + 2 * ROW_COUNT,
};
/** Quest list colours: done, not started. */
const UNLOCKED_COLOR = "00ff00";
const LOCKED_COLOR = "ff0000";
const LIST_TOP = 58;
const BUTTONS_HEIGHT = 26;
const SCROLLBAR_WIDTH = 16;
const MARGIN = 4;
const uid = (component) => (GROUP_ID << 16) | component;
const ROW_UIDS = Array.from({ length: ROW_COUNT }, (_, slot) => uid(COMPONENT.ROW_LABEL_START + slot));
const BACK_UIDS = [uid(COMPONENT.BACK_BUTTON), uid(COMPONENT.BACK_LABEL)];
const LAND_UIDS = [uid(COMPONENT.LAND_BUTTON), uid(COMPONENT.LAND_LABEL)];

/** Players with the panel showing, so an unlock or a mount redraws it. */
const showing = new WeakSet();

const text = (overrides) => ({
  type: TYPE_TEXT, text: "", fontId: 494, textColor: 0xe8ded0, textShadowed: true, yTextAlignment: 1, ...overrides,
});
const box = (overrides) => ({
  type: TYPE_RECTANGLE, filled: true, color: 0x2b241b, mouseOverColor: 0x3a3125, ...overrides,
});
// Mode 1 on an axis: the size is the parent's minus the raw value, so the panel fills the tab.
const fillWidth = (trim) => ({ widthMode: 1, rawWidth: trim });

function buildInterface() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(COMPONENT.ROOT, -1, { widthMode: 1, heightMode: 1, rawWidth: 0, rawHeight: 0, width: 190, height: 261 });
  add(COMPONENT.TITLE, root, text({ rawX: 0, rawY: 2, ...fillWidth(0), rawHeight: 18, width: 190, height: 18,
    text: "Mounts", fontId: 496, textColor: 0xff981f, xTextAlignment: 1 }));
  add(COMPONENT.STATUS, root, text({ rawX: 0, rawY: 20, ...fillWidth(0), rawHeight: 14, width: 190, height: 14,
    textColor: 0xffd27f, xTextAlignment: 1 }));
  add(COMPONENT.SEARCH_BOX, root, box({ rawX: MARGIN, rawY: 36, ...fillWidth(2 * MARGIN), rawHeight: 18, width: 182, height: 18,
    actions: ["Search"], flags: FLAG_OP1 }));
  add(COMPONENT.SEARCH_INPUT, root, text({ rawX: MARGIN + 4, rawY: 36, ...fillWidth(2 * MARGIN + 8), rawHeight: 18,
    width: 174, height: 18, actions: ["Search"], flags: FLAG_OP1 }));
  add(COMPONENT.DATA, root, { type: TYPE_TEXT, hidden: true, isHidden: true });
  const listHeightTrim = LIST_TOP + BUTTONS_HEIGHT + 4;
  const list = add(COMPONENT.LIST_VIEW, root, {
    rawX: MARGIN, rawY: LIST_TOP, ...fillWidth(2 * MARGIN + SCROLLBAR_WIDTH), heightMode: 1, rawHeight: listHeightTrim,
    width: 166, height: 261 - listHeightTrim, scrollWidth: 166, scrollHeight: 261 - listHeightTrim,
  });
  add(COMPONENT.LIST_SCROLLBAR, root, {
    rawX: MARGIN, rawY: LIST_TOP, xPositionMode: 2, rawWidth: SCROLLBAR_WIDTH, heightMode: 1, rawHeight: listHeightTrim,
    width: SCROLLBAR_WIDTH, height: 261 - listHeightTrim, noClickThrough: true,
  });
  for (let slot = 0; slot < ROW_COUNT; slot++) {
    add(COMPONENT.ROW_BACKGROUND_START + slot, list, { type: TYPE_RECTANGLE, filled: true, opacity: 255,
      rawY: slot * ROW_HEIGHT, ...fillWidth(0), rawHeight: ROW_HEIGHT, width: 166, height: ROW_HEIGHT, mouseOverColor: 0x3a3125 });
    // The row's click target ("Mount <name>"); the coloured name is the text column drawn over it.
    add(COMPONENT.ROW_LABEL_START + slot, list, text({ rawX: 0, rawY: slot * ROW_HEIGHT, ...fillWidth(0), rawHeight: ROW_HEIGHT,
      width: 166, height: ROW_HEIGHT, actions: ["Mount"], flags: FLAG_OP1 }));
    add(COMPONENT.ROW_TEXT_START + slot, list, text({ rawX: 4, rawY: 0, ...fillWidth(8), rawHeight: ROW_HEIGHT,
      width: 158, height: ROW_HEIGHT }));
  }
  // Back and Land along the bottom, each half the width.
  const buttonY = BUTTONS_HEIGHT;
  for (const [button, label, name, xMode] of [
    [COMPONENT.BACK_BUTTON, COMPONENT.BACK_LABEL, "Back", 0],
    [COMPONENT.LAND_BUTTON, COMPONENT.LAND_LABEL, "Land", 2],
  ]) {
    const place = { rawX: MARGIN, xPositionMode: xMode, rawY: MARGIN, yPositionMode: 2, rawWidth: 88, rawHeight: buttonY - 4,
      width: 88, height: buttonY - 4 };
    add(button, root, box({ ...place, color: 0x4a3b28, mouseOverColor: 0x5e4b33, actions: [name], flags: FLAG_OP1 }));
    add(label, root, text({ ...place, text: name, textColor: 0xffd27f, xTextAlignment: 1, actions: [name], flags: FLAG_OP1 }));
  }
  return {
    groupId: GROUP_ID, widgets,
    search: {
      inputComponent: COMPONENT.SEARCH_INPUT, backgroundComponent: COMPONENT.SEARCH_BOX,
      dataComponent: COMPONENT.DATA, maxLength: 30, placeholder: "<col=8f7f66>Search mounts...</col>",
      caret: "|", textTemplate: "%s", focusColor: 0x3a3125, blurColor: 0x2b241b, focusOnOpen: false,
    },
    list: {
      viewComponent: COMPONENT.LIST_VIEW, scrollbarComponent: COMPONENT.LIST_SCROLLBAR,
      slotCount: ROW_COUNT, columns: 1, rowHeight: ROW_HEIGHT,
      backgroundStart: COMPONENT.ROW_BACKGROUND_START, iconStart: COMPONENT.ROW_LABEL_START,
      itemLabel: "", textOnly: true, clickable: true, nameTarget: true,
      stripeColors: [0x2b241b, 0x241e17],
      textColumns: [{ start: COMPONENT.ROW_TEXT_START, field: "label" }],
    },
  };
}

/** The panel's rows: every creature the player could unlock (all of them for an admin), by name. */
function rows(creatures, unlocked) {
  return creatures
    .map((creature) => {
      const open = unlocked(creature);
      const speed = `${creature.speed} tiles a tick`;
      return {
        id: creature.npcId, name: creature.display, terms: [speed],
        panel: { label: `<col=${open ? UNLOCKED_COLOR : LOCKED_COLOR}>${creature.display}</col>` },
        open,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Shows the panel in the Magic tab and switches to it. */
function open(player, creatures, unlocked) {
  const sender = player.getPacketSender();
  sender.sendMagicTabInterface(GROUP_ID);
  sender.sendTab(MAGIC_SIDE_BUTTON);
  showing.add(player);
  refresh(player, creatures, unlocked);
}

/** Redraws the rows and the count, if the panel is showing. */
function refresh(player, creatures, unlocked) {
  if (!showing.has(player)) return;
  const list = rows(creatures, unlocked);
  const count = list.filter((row) => row.open).length;
  const sender = player.getPacketSender();
  sender.sendString(JSON.stringify(list.map(({ open: _open, ...row }) => row)), uid(COMPONENT.DATA));
  sender.sendString(`Unlocked: ${count} of ${list.length}`, uid(COMPONENT.STATUS));
}

/** Puts the spellbook back in the Magic tab. */
function close(player) {
  if (!showing.has(player)) return;
  showing.delete(player);
  player.getPacketSender().sendTabInterface(MAGIC_TAB, player.getSpellbook().getInterfaceId());
}

function isShowing(player) {
  return showing.has(player);
}

module.exports = {
  GROUP_ID, COMPONENT, ROW_UIDS, BACK_UIDS, LAND_UIDS, uid,
  buildInterface, rows, open, refresh, close, isShowing,
};
