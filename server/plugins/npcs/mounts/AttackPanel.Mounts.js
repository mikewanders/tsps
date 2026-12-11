/**
 * The mount's attacks, in the combat tab while riding a creature that breathes (as a weapon puts
 * its attack styles there): the creature's breaths to pick from, like a weapon's styles, and its
 * special attacks, which arm the next attack for their special attack energy. Landing puts the
 * weapon's tab back.
 *
 * Custom content (OSRS has no mounts): a server-defined interface (docs/agents/interfaces.md).
 */
const { FLAG_OP1, TYPE_RECTANGLE, TYPE_TEXT, createWidgetGroup } = require("../../interface/widgetGroup");

const GROUP_ID = 30141;
/**
 * The combat tab's pane on the gameframe (toplevel 161:76), as Sailing's side panel uses it.
 * sendTabInterface(0, ...) can't put this there: it always mounts the weapon's panel (593).
 */
const COMBAT_TAB_UID = (161 << 16) | 76;
const ROW_COUNT = 8;
const ROW_HEIGHT = 24;
const COMPONENT = {
  ROOT: 0, TITLE: 1, STATUS: 2, SPECIAL: 3, LIST_VIEW: 6,
  LAND_BUTTON: 8, LAND_LABEL: 9,
  ROW_BACKGROUND_START: 20, ROW_LABEL_START: 20 + ROW_COUNT, ROW_TEXT_START: 20 + 2 * ROW_COUNT,
};
const SELECTED_COLOR = "ffff00";
const STYLE_COLOR = "ff981f";
const SPECIAL_COLOR = "00ffff";
const ARMED_COLOR = "00ff00";
const SHORT_COLOR = "7f7f7f";
const LIST_TOP = 62;
const BUTTONS_HEIGHT = 26;
const MARGIN = 4;
const uid = (component) => (GROUP_ID << 16) | component;
const ROW_UIDS = Array.from({ length: ROW_COUNT }, (_, slot) => uid(COMPONENT.ROW_LABEL_START + slot));
const LAND_UIDS = [uid(COMPONENT.LAND_BUTTON), uid(COMPONENT.LAND_LABEL)];

/** Players with the panel in their combat tab. */
const showing = new WeakSet();

const text = (overrides) => ({
  type: TYPE_TEXT, text: "", fontId: 494, textColor: 0xe8ded0, textShadowed: true, yTextAlignment: 1, ...overrides,
});
const fillWidth = (trim) => ({ widthMode: 1, rawWidth: trim });

function buildInterface() {
  const { widgets, add } = createWidgetGroup(GROUP_ID);
  const root = add(COMPONENT.ROOT, -1, { widthMode: 1, heightMode: 1, rawWidth: 0, rawHeight: 0, width: 190, height: 261 });
  add(COMPONENT.TITLE, root, text({ rawX: 0, rawY: 2, ...fillWidth(0), rawHeight: 18, width: 190, height: 18,
    fontId: 496, textColor: 0xff981f, xTextAlignment: 1 }));
  add(COMPONENT.STATUS, root, text({ rawX: 0, rawY: 20, ...fillWidth(0), rawHeight: 14, width: 190, height: 14,
    textColor: 0xffd27f, xTextAlignment: 1 }));
  add(COMPONENT.SPECIAL, root, text({ rawX: 0, rawY: 36, ...fillWidth(0), rawHeight: 14, width: 190, height: 14,
    textColor: 0x00ffff, xTextAlignment: 1 }));
  // Plain rows the server writes, not the search runtime's list: the client drives one runtime
  // list at a time, and the Mounts panel in the Magic tab is open beside this one. As an
  // overlay the runtime leaves that list's state alone when this opens and closes.
  const list = add(COMPONENT.LIST_VIEW, root, {
    rawX: MARGIN, rawY: LIST_TOP, ...fillWidth(2 * MARGIN), rawHeight: ROW_COUNT * ROW_HEIGHT,
    width: 182, height: ROW_COUNT * ROW_HEIGHT,
  });
  for (let slot = 0; slot < ROW_COUNT; slot++) {
    add(COMPONENT.ROW_BACKGROUND_START + slot, list, { type: TYPE_RECTANGLE, filled: true, opacity: 255, color: 0x3a3125,
      rawY: slot * ROW_HEIGHT, ...fillWidth(0), rawHeight: ROW_HEIGHT - 2, width: 182, height: ROW_HEIGHT - 2,
      mouseOverColor: 0x5e4b33, hidden: true, isHidden: true });
    add(COMPONENT.ROW_TEXT_START + slot, list, text({ rawX: 6, rawY: slot * ROW_HEIGHT, ...fillWidth(12),
      rawHeight: ROW_HEIGHT - 2, width: 170, height: ROW_HEIGHT - 2, hidden: true, isHidden: true }));
    // The row's click target, over its text.
    add(COMPONENT.ROW_LABEL_START + slot, list, text({ rawX: 0, rawY: slot * ROW_HEIGHT, ...fillWidth(0),
      rawHeight: ROW_HEIGHT - 2, width: 182, height: ROW_HEIGHT - 2, actions: ["Use"], flags: FLAG_OP1,
      hidden: true, isHidden: true }));
  }
  const place = { rawX: MARGIN, rawY: MARGIN, yPositionMode: 2, ...fillWidth(2 * MARGIN), rawHeight: BUTTONS_HEIGHT - 4,
    width: 182, height: BUTTONS_HEIGHT - 4 };
  add(COMPONENT.LAND_BUTTON, root, { type: TYPE_RECTANGLE, filled: true, ...place, color: 0x4a3b28, mouseOverColor: 0x5e4b33,
    actions: ["Land"], flags: FLAG_OP1 });
  add(COMPONENT.LAND_LABEL, root, text({ ...place, text: "Land", textColor: 0xffd27f, xTextAlignment: 1, actions: ["Land"],
    flags: FLAG_OP1 }));
  return { groupId: GROUP_ID, widgets, overlay: true };
}

/** The row a click landed on, from its button uid; -1 for none. */
function slotOf(buttonId) {
  return ROW_UIDS.indexOf(buttonId);
}

/**
 * The rows: `{ id: index, name, panel: { label } }`. The chosen style is yellow and marked, an
 * armed special green, a special the energy can't pay for grey.
 */
function rows(attacks, { style, armed, energy }) {
  return attacks.map((attack, index) => {
    let color = attack.cost ? SPECIAL_COLOR : STYLE_COLOR;
    let mark = "";
    if (!attack.cost && index === style) { color = SELECTED_COLOR; mark = "> "; }
    if (attack.cost && index === armed) { color = ARMED_COLOR; mark = "> "; }
    if (attack.cost && index !== armed && energy < attack.cost) color = SHORT_COLOR;
    const cost = attack.cost ? ` (${attack.cost}%)` : "";
    return { id: index, name: attack.name, panel: { label: `<col=${color}>${mark}${attack.name}${cost}</col>` } };
  });
}

/** Puts the panel in the combat tab (again, after the weapon's panel replaced it). */
function open(player, view) {
  player.getPacketSender().sendSubInterface(COMBAT_TAB_UID, GROUP_ID);
  showing.add(player);
  refresh(player, view);
}

/** Redraws the rows and lines, if the panel is showing. */
function refresh(player, view) {
  if (!showing.has(player)) return;
  const sender = player.getPacketSender();
  sender.sendString(view.title, uid(COMPONENT.TITLE));
  sender.sendString(`Max hit ${view.maxHit} - reach ${view.range} tiles`, uid(COMPONENT.STATUS));
  sender.sendString(view.hasSpecials ? `Special attack: ${view.energy}%` : "", uid(COMPONENT.SPECIAL));
  const list = rows(view.attacks, view);
  for (let slot = 0; slot < ROW_COUNT; slot++) {
    const row = list[slot];
    sender.sendString(row ? row.panel.label : "", uid(COMPONENT.ROW_TEXT_START + slot));
    for (const start of [COMPONENT.ROW_BACKGROUND_START, COMPONENT.ROW_TEXT_START, COMPONENT.ROW_LABEL_START]) {
      sender.sendInterfaceDisplayState(uid(start + slot), !row);
    }
  }
}

/** Forgets the panel; the caller puts the weapon's tab back (WeaponInterfaceManager.assign). */
function close(player) {
  showing.delete(player);
}

function isShowing(player) {
  return showing.has(player);
}

module.exports = { GROUP_ID, COMBAT_TAB_UID, COMPONENT, ROW_UIDS, LAND_UIDS, uid, buildInterface, slotOf, rows, open, refresh, close, isShowing };
