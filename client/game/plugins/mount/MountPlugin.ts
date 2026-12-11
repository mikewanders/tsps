import { GameState } from "@runelite/api/GameState";
import type { GameStateChanged } from "@runelite/api/events";
import { ConfigManager } from "@runelite/client/config/ConfigManager";
import { Plugin, type PluginDescriptor } from "@runelite/client/plugins/Plugin";
import { CLIENT_TOKEN, inject } from "@runelite/client/plugins/PluginInjector";
import { appendCustomDefinitions, getCustomDefinitionKey } from "../../../custom/definitions/CustomDefinitionStore";
import { MenuManager } from "@runelite/client/menus/MenuManager";
import { WidgetMenuOption } from "@runelite/client/menus/WidgetMenuOption";
import { sendChat } from "../../../network/ServerConnection";
import { NpcModelLoader } from "../../../rs/config/npctype/NpcModelLoader";
import { Projectile } from "../../../render/projectiles/Projectile";
import { stripTags } from "../npcindicators/npcMatching";
import type { OsrsClient } from "../../OsrsClient";
import { idleFrame } from "../distantworld/DistantWorldState";
import type { CosmeticNpc } from "../ScenePresentation";
import { MountConfig } from "./MountConfig";
import type { MountRider } from "./MountRiders";

/** The game frames (fixed, resizable, resizable bottom-line) whose side buttons include Magic. */
const TOPLEVEL_GROUPS = [548, 161, 164];
/** The Magic side button's op, and the option this plugin adds to its menu. */
const MAGIC_OP = "Magic";
const MOUNTS_OP = "Mounts";
/** How often to look for the Magic buttons again while the frames are still loading. */
const MENU_RETRY_MS = 1000;

/** World units in a tile. */
const TILE = 128;
/** How big a 100% mount is, measured along its body or up its height, whichever is greater. */
const MOUNT_SIZE_UNITS = 320;
/** The scaled copies of creatures live at these NPC ids, on this client only. */
const FIRST_MOUNT_TYPE_ID = 65000;
const LAST_MOUNT_TYPE_ID = 65534;
/** A client cycle: animation frame lengths count these. */
const CLIENT_CYCLE_MS = 20;
/** The mount keeps flying this long after the rider last moved, then hovers. */
const MOVING_GRACE_MS = 200;
/** The saddle is the top of the creature's back: this share of the way up the middle of its body. */
const SADDLE_PERCENTILE = 0.85;
/** The middle of the body: this share of its length and width either side of the centre. */
const SADDLE_COLUMN_SHARE = 0.15;
const SADDLE_COLUMN_MIN_UNITS = 24;
/** The mouth: this share of the creature's length out from the middle of its body, toward its target. */
const MOUTH_REACH_SHARE = 0.45;
/** A breath never starts closer to its target than this share of the way there. */
const MOUTH_MAX_SHARE = 0.8;
/** The cosmetic NPC key of this player's own mount; other riders' add their server id. */
const OWN_MOUNT_KEY = "mount";

type Model = { verticesCount: number; verticesX: ArrayLike<number>; verticesY: ArrayLike<number>; verticesZ: ArrayLike<number> };
type Mount = {
    npcId: number; typeId: number; size: number; definitionKey: string;
    hover: number; fly: number;
    /** The saddle's height above the creature's feet while it hovers, for the camera. */
    saddle: number;
    /** Where the middle of its body is, from its origin (model units): it is moved to put that under the rider. */
    centreX: number; centreZ: number;
    /** How far its mouth is from the middle of its body (world units). */
    reach: number;
};
type Pose = { seqId: number; frameId: number };
type Attack = { seqId: number; startedAt: number };
/** A player riding in view (this one too), in this frame. */
type Rider = { serverId: number; pid: number; mount: Mount; own: boolean };
/** How each rider's creature moved and is posed, by their server id. */
type RiderState = { lastX: number; lastY: number; movedAt: number; pose: Pose };

/** The middle of a posed creature's body, from its origin (model units, unrotated). */
export function bodyCentre(model: Model): { x: number; z: number } | undefined {
    const n = model.verticesCount;
    if (!n) return undefined;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
        minX = Math.min(minX, model.verticesX[i]); maxX = Math.max(maxX, model.verticesX[i]);
        minZ = Math.min(minZ, model.verticesZ[i]); maxZ = Math.max(maxZ, model.verticesZ[i]);
    }
    return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
}

/** The top of a posed creature's back, in world units above its origin. */
export function saddleHeight(model: Model): number | undefined {
    const n = model.verticesCount;
    if (!n) return undefined;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, top = 0;
    for (let i = 0; i < n; i++) {
        minX = Math.min(minX, model.verticesX[i]); maxX = Math.max(maxX, model.verticesX[i]);
        minZ = Math.min(minZ, model.verticesZ[i]); maxZ = Math.max(maxZ, model.verticesZ[i]);
        top = Math.max(top, -model.verticesY[i]);
    }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    const rx = Math.max(SADDLE_COLUMN_MIN_UNITS, (maxX - minX) * SADDLE_COLUMN_SHARE);
    const rz = Math.max(SADDLE_COLUMN_MIN_UNITS, (maxZ - minZ) * SADDLE_COLUMN_SHARE);
    const heights: number[] = [];
    for (let i = 0; i < n; i++) {
        if (Math.abs(model.verticesX[i] - cx) <= rx && Math.abs(model.verticesZ[i] - cz) <= rz) heights.push(-model.verticesY[i]);
    }
    if (heights.length < 3) return top * 0.6;
    heights.sort((a, b) => a - b);
    return heights[Math.min(heights.length - 1, Math.floor(heights.length * SADDLE_PERCENTILE))];
}

/**
 * Draws the creature a player rides (the server's ::mount) under them, scaled from its model,
 * hovering or flying with its own animations at a fixed height, the rider on its back; for this
 * player the camera follows. Other riders in view are drawn the same way, from what the server
 * says they ride, so what flies between two riders leaves one creature's mouth and reaches the
 * other up in the air.
 */
export class MountPlugin extends Plugin {
    static descriptor: PluginDescriptor = {
        name: "Mount",
        description: "Draws the creature you ride with ::mount under you and flies you both above the ground.",
        tags: ["mount", "fly", "ride", "dragon"],
        enabledByDefault: true,
        configKey: "mountplugin",
    };

    static config = MountConfig;

    private readonly client = inject<OsrsClient>(CLIENT_TOKEN);
    private readonly config = inject(ConfigManager).getConfig(MountConfig);
    private readonly menuManager = inject(MenuManager);
    /** "Mounts" on the Magic side buttons, once they're found (RuneLite's managed custom menus). */
    private mountsOption?: WidgetMenuOption;
    private menuSearchedAt = -Infinity;
    /** The scaled creatures, by `${npc}:${hover}:${fly}`, made for the current size and definitions. */
    private readonly mounts = new Map<string, Mount>();
    private mountsMadeFor = "";
    private readonly riderStates = new Map<number, RiderState>();
    /** Projectiles found leaving a rider's tile, by that rider's server id. */
    private readonly launchers = new WeakMap<Projectile, number>();
    private nextTypeId = FIRST_MOUNT_TYPE_ID;
    private models?: NpcModelLoader;
    /** Saddle heights by `${typeId}:${seq}:${frame}`, so the rider rises and falls with each wingbeat. */
    private readonly saddles = new Map<string, number>();
    /** The camera focus height scripts set, and what this plugin last raised it to. */
    private cameraBase?: number;
    private cameraApplied?: number;

    protected async startUp(): Promise<void> {
        this.forgetMounts();
        Projectile.destinationListeners.add(this.flyBetweenMounts);
    }

    protected async shutDown(): Promise<void> {
        Projectile.destinationListeners.delete(this.flyBetweenMounts);
        this.removeMountsOption();
        this.forgetMounts();
        this.restoreCamera();
    }

    private forgetMounts(): void {
        this.mounts.clear();
        this.riderStates.clear();
        this.saddles.clear();
    }

    onGameStateChanged(event: GameStateChanged): void {
        const state = event.getGameState();
        if (state === GameState.LOGGED_IN || state === GameState.LOADING) return;
        // Mounts aren't saved: a new login starts on foot. The server says at login whether its
        // world has mounts, before the loading screen ends, so that leaves it alone.
        this.client.mountNpcId = -1;
        this.client.mountAttack = undefined;
        this.client.mountRiders = new Map();
        if (state === GameState.LOGIN_SCREEN || state === GameState.HOPPING) {
            this.client.mountsAvailable = false;
            this.removeMountsOption();
        }
        this.riderStates.clear();
        this.restoreCamera();
    }

    /**
     * "Mounts" on the Magic side button, on worlds with mounts: opens the server's Mounts panel in
     * that tab (::mounts). The buttons are found by their "Magic" op in each game frame.
     */
    private addMountsOption(): void {
        if (this.mountsOption || !this.client.mountsAvailable) return;
        const now = performance.now();
        if (now - this.menuSearchedAt < MENU_RETRY_MS) return;
        this.menuSearchedAt = now;
        const manager = this.client.widgetManager;
        const ids: number[] = [];
        for (const group of TOPLEVEL_GROUPS) {
            if (!manager?.isGroupLoaded(group)) continue;
            for (const widget of manager.getGroup(group)?.widgetsByUid.values() ?? []) {
                if ((widget.actions ?? []).some((op: unknown) => stripTags(String(op ?? "")) === MAGIC_OP)) ids.push(widget.uid);
            }
        }
        if (!ids.length) return;
        this.mountsOption = new WidgetMenuOption(MOUNTS_OP, "", ...ids);
        this.menuManager.addManagedCustomMenu(this.mountsOption, () => sendChat(`::${MOUNTS_OP.toLowerCase()}`, "public", 0));
    }

    private removeMountsOption(): void {
        if (this.mountsOption) this.menuManager.removeManagedCustomMenu(this.mountsOption);
        this.mountsOption = undefined;
        this.menuSearchedAt = -Infinity;
    }

    cosmeticNpcs(): readonly CosmeticNpc[] {
        const riders = this.riders();
        for (const serverId of this.riderStates.keys()) {
            if (!riders.some(rider => rider.serverId === serverId)) this.riderStates.delete(serverId);
        }
        return riders.map(rider => this.creatureUnder(rider, performance.now()));
    }

    /** One rider's creature, posed for this frame, under them. */
    private creatureUnder({ serverId, pid, mount, own }: Rider, now: number): CosmeticNpc {
        const ecs = this.client.playerEcs;
        const x = ecs.getX(pid), y = ecs.getY(pid);
        let state = this.riderStates.get(serverId);
        if (!state) this.riderStates.set(serverId, state = { lastX: x, lastY: y, movedAt: -Infinity, pose: { seqId: mount.hover, frameId: 0 } });
        if (x !== state.lastX || y !== state.lastY) {
            state.lastX = x;
            state.lastY = y;
            state.movedAt = now;
        }
        // A breath plays once over the flight, then it flies or hovers again.
        const attack = this.attackPose(serverId, own, now);
        const seqId = attack?.seqId ?? (now - state.movedAt < MOVING_GRACE_MS ? mount.fly : mount.hover);
        state.pose = attack ?? { seqId, frameId: this.frame(seqId, now) };
        // Turn the body's middle the way the creature faces (the actor shader's rotation), and
        // move the creature back by it, so the rider sits mid-back, not on its head.
        const rotation = ecs.getRotation(pid) & 2047;
        const angle = rotation * 2 * Math.PI / 2048, cos = Math.cos(angle), sin = Math.sin(angle);
        const offsetX = mount.centreX * cos + mount.centreZ * sin;
        const offsetY = -mount.centreX * sin + mount.centreZ * cos;
        return {
            key: own ? OWN_MOUNT_KEY : `${OWN_MOUNT_KEY}:${serverId}`,
            typeId: mount.typeId,
            x: (x - offsetX) / TILE,
            y: (y - offsetY) / TILE,
            plane: ecs.getLevel(pid),
            rotation,
            seqId,
            frameId: state.pose.frameId,
            elevation: this.altitude(),
        };
    }

    playerElevation(playerEcsIndex: number): number | undefined {
        const rider = this.riderAt(playerEcsIndex);
        if (!rider) return undefined;
        const pose = this.riderStates.get(rider.serverId)?.pose;
        const saddle = (pose && this.saddleAt(rider.mount, pose.seqId, pose.frameId)) ?? rider.mount.saddle;
        return this.altitude() + this.seat(saddle);
    }

    afterFrame(): void {
        this.addMountsOption();
        const mount = this.ownMount();
        if (!mount || this.localPlayer() === undefined) {
            this.restoreCamera();
            return;
        }
        // A script that sets the focus height while riding sets the base it rises from.
        if (this.cameraApplied === undefined || this.client.camFollowHeight !== this.cameraApplied) {
            this.cameraBase = this.client.camFollowHeight;
        }
        // The camera follows the hovering saddle, not each wingbeat.
        this.cameraApplied = (this.cameraBase ?? 0) + this.altitude() + this.seat(mount.saddle);
        this.client.camFollowHeight = this.cameraApplied;
    }

    private restoreCamera(): void {
        if (this.cameraApplied !== undefined && this.client.camFollowHeight === this.cameraApplied && this.cameraBase !== undefined) {
            this.client.camFollowHeight = this.cameraBase;
        }
        this.cameraBase = this.cameraApplied = undefined;
    }

    private altitude(): number {
        return Math.max(0, Number(this.config.altitude()) || 0) * TILE;
    }

    /** The saddle moved by the Seat height setting (world units, 0 by default). */
    private seat(saddle: number): number {
        return Math.max(0, saddle + (Number(this.config.seat()) || 0));
    }

    private localPlayer(): number | undefined {
        return this.visiblePlayer(this.client.controlledPlayerServerId);
    }

    /** A player's ECS index, when they're in the main world (not aboard a boat's own view). */
    private visiblePlayer(serverId: number): number | undefined {
        const ecs = this.client.playerEcs;
        const pid = ecs?.getIndexForServerId(serverId);
        return pid === undefined || ecs.getWorldViewId(pid) >= 0 ? undefined : pid;
    }

    private frame(seqId: number, now: number): number {
        if (seqId < 0) return 0;
        try {
            const seq = this.client.seqTypeLoader.load(seqId);
            return seq?.isSkeletalSeq()
                ? Math.floor(now / 100) * 5 % Math.max(1, seq.getSkeletalDuration())
                : idleFrame(seq?.frameLengths ?? [], now);
        } catch {
            return 0;
        }
    }

    /** A rider's creature's attack (a breath), played once from the start, or undefined once it has ended. */
    private attackPose(serverId: number, own: boolean, now: number): Pose | undefined {
        const other = own ? undefined : this.client.mountRiders.get(serverId);
        const attack: Attack | undefined = own ? this.client.mountAttack : other?.attack;
        if (!attack) return undefined;
        const frameId = this.onceFrame(attack.seqId, now - attack.startedAt);
        if (frameId === undefined) {
            if (own) this.client.mountAttack = undefined;
            else if (other) other.attack = undefined;
            return undefined;
        }
        return { seqId: attack.seqId, frameId };
    }

    /** The frame `elapsed` ms into one play of an animation, or undefined after its last. */
    private onceFrame(seqId: number, elapsed: number): number | undefined {
        const cycles = Math.max(0, Math.floor(elapsed / CLIENT_CYCLE_MS));
        try {
            const seq = this.client.seqTypeLoader.load(seqId);
            if (!seq) return undefined;
            if (seq.isSkeletalSeq()) {
                const duration = seq.getSkeletalDuration();
                return cycles < duration ? cycles : undefined;
            }
            let left = cycles;
            const lengths = seq.frameLengths ?? [];
            for (let i = 0; i < lengths.length; i++) {
                left -= Math.max(1, lengths[i]);
                if (left < 0) return i;
            }
            return undefined;
        } catch {
            return undefined;
        }
    }

    /**
     * What a rider launches (the creature's breath, their own spells) leaves the creature's mouth,
     * up where it flies, and goes straight to the target; what's launched at a rider flies up to
     * them. The server sends both from and to the players' tiles, on the ground, and (as live
     * does) never names the player who launched it: a rider on its source tile did.
     */
    private readonly flyBetweenMounts = (projectile: Projectile): void => {
        const target = this.riderOf(projectile.targetActor);
        if (target) projectile.liftDestination(this.playerElevation(target.pid) ?? 0);
        if (projectile.hasStarted()) return;
        const source = this.launcherOf(projectile);
        if (!source) return;
        const ecs = this.client.playerEcs;
        const x = ecs.getX(source.pid), y = ecs.getY(source.pid);
        const to = projectile.getTarget();
        const dx = to.x - x, dy = to.y - y;
        const distance = Math.hypot(dx, dy);
        if (distance < 1) return;
        const reach = Math.min(source.mount.reach, distance * MOUTH_MAX_SHARE);
        projectile.relaunchFrom(x + dx / distance * reach, y + dy / distance * reach,
            this.altitude() + source.mount.saddle, { straight: true });
    };

    /**
     * The rider who launched it: the one it names, else the one on the tile it was sent from,
     * remembered, as relaunching moves it off that tile.
     */
    private launcherOf(projectile: Projectile): Rider | undefined {
        if (projectile.sourceActor) return this.riderOf(projectile.sourceActor);
        const known = this.launchers.get(projectile);
        if (known !== undefined) return this.riderOf({ kind: "player", serverId: known });
        const from = projectile.getSource();
        const tileX = Math.floor(from.x / TILE), tileY = Math.floor(from.y / TILE);
        const ecs = this.client.playerEcs;
        // Never its own target: two riders can share a tile.
        const target = projectile.targetActor?.kind === "player" ? projectile.targetActor.serverId : undefined;
        const rider = this.riders().find(({ serverId, pid }) => serverId !== target &&
            Math.floor(ecs.getX(pid) / TILE) === tileX && Math.floor(ecs.getY(pid) / TILE) === tileY);
        if (rider) this.launchers.set(projectile, rider.serverId);
        return rider;
    }

    /** The riders in view this frame, this player first when they ride. */
    private riders(): Rider[] {
        if (!this.isStarted()) return [];
        const riders: Rider[] = [];
        const own = this.client.controlledPlayerServerId;
        const add = (serverId: number, npcId: number, hover: number, fly: number) => {
            const pid = this.visiblePlayer(serverId);
            const mount = pid === undefined ? undefined : this.mountFor(npcId, hover, fly);
            if (pid !== undefined && mount) riders.push({ serverId, pid, mount, own: serverId === own });
        };
        if (this.client.mountNpcId >= 0) add(own, this.client.mountNpcId, this.client.mountHoverSeqId, this.client.mountFlySeqId);
        for (const [serverId, rider] of this.client.mountRiders as Map<number, MountRider>) {
            if (serverId !== own) add(serverId, rider.npcId, rider.hover, rider.fly);
        }
        return riders;
    }

    private riderAt(playerEcsIndex: number): Rider | undefined {
        const serverId = this.client.playerEcs?.getServerIdForIndex(playerEcsIndex);
        return serverId === undefined ? undefined : this.riderOf({ kind: "player", serverId });
    }

    private riderOf(actor: Projectile["sourceActor"]): Rider | undefined {
        if (actor?.kind !== "player" || !this.isStarted()) return undefined;
        const { serverId } = actor;
        const own = serverId === this.client.controlledPlayerServerId;
        const other = own ? undefined : this.client.mountRiders.get(serverId);
        if (own ? this.client.mountNpcId < 0 : !other) return undefined;
        const pid = this.visiblePlayer(serverId);
        const mount = own ? this.ownMount() : this.mountFor(other!.npcId, other!.hover, other!.fly);
        return pid === undefined || !mount ? undefined : { serverId, pid, mount, own };
    }

    private modelLoader(): NpcModelLoader | undefined {
        const c = this.client;
        if (this.models) return this.models;
        if (!c.modelLoader || !c.textureLoader || !c.seqFrameLoader) return undefined;
        return this.models = new NpcModelLoader(c.npcTypeLoader, c.modelLoader, c.textureLoader,
            c.seqTypeLoader, c.seqFrameLoader, c.skeletalSeqLoader, c.varManager, 8);
    }

    /** The saddle in one frame of one animation, measured once and remembered. */
    private saddleAt(mount: Mount, seqId: number, frameId: number): number | undefined {
        const key = `${mount.typeId}:${seqId}:${frameId}`;
        const known = this.saddles.get(key);
        if (known !== undefined) return known;
        try {
            const model = this.posed(mount.typeId, seqId, frameId);
            const saddle = model ? saddleHeight(model) : undefined;
            if (saddle !== undefined) this.saddles.set(key, saddle);
            return saddle;
        } catch {
            return undefined;
        }
    }

    private posed(typeId: number, seqId: number, frameId: number): Model | undefined {
        const type = this.client.npcTypeLoader.load(typeId);
        return this.modelLoader()?.getModel(type, seqId, frameId) as Model | undefined;
    }

    /** The mount the server says this player rides, made once its models load. */
    private ownMount(): Mount | undefined {
        const c = this.client;
        return c.mountNpcId < 0 ? undefined : this.mountFor(c.mountNpcId, c.mountHoverSeqId, c.mountFlySeqId);
    }

    /** A creature as ridden (its scaled copy, measured), made once its models load and shared by its riders. */
    private mountFor(npcId: number, hover: number, fly: number): Mount | undefined {
        if (!this.isStarted() || npcId < 0) return undefined;
        const size = Number(this.config.size()) || 100;
        const madeFor = `${size}:${getCustomDefinitionKey()}`;
        if (madeFor !== this.mountsMadeFor) {
            this.mounts.clear();
            this.mountsMadeFor = madeFor;
        }
        const key = `${npcId}:${hover}:${fly}`;
        const known = this.mounts.get(key);
        if (known) return known;
        try {
            const mount = this.makeMount(npcId, size, hover, fly);
            if (mount) this.mounts.set(key, mount);
            // Making one adds its definition, which changes the key: the mounts made so far stay.
            this.mountsMadeFor = `${size}:${getCustomDefinitionKey()}`;
            return mount;
        } catch (error) {
            console.warn("[mount] could not make the mount", error);
            return undefined;
        }
    }

    private makeMount(npcId: number, size: number, hoverSeqId: number, flySeqId: number): Mount | undefined {
        let type: any = this.client.npcTypeLoader.load(npcId);
        // A creature that changes form rides as the form it shows now.
        if (type?.transforms) type = type.transform(this.client.varManager, this.client.npcTypeLoader);
        const ids: number[] = type?.modelIds ?? [];
        if (!ids.length) return undefined;
        let height = 0, minX = 0, maxX = 0, minZ = 0, maxZ = 0;
        for (const id of ids) {
            const model = this.client.modelLoader.getModel(id);
            if (!model) return undefined; // still loading: try again next frame
            for (let i = 0; i < model.verticesCount; i++) {
                height = Math.max(height, -model.verticesY[i]);
                minX = Math.min(minX, model.verticesX[i]); maxX = Math.max(maxX, model.verticesX[i]);
                minZ = Math.min(minZ, model.verticesZ[i]); maxZ = Math.max(maxZ, model.verticesZ[i]);
            }
        }
        const measure = Math.max(height, 0.5 * Math.max(maxX - minX, maxZ - minZ), 1);
        const scale = Math.round(Math.min(2048, Math.max(8, TILE * MOUNT_SIZE_UNITS * (size / 100) / measure)));
        const typeId = this.nextTypeId;
        this.nextTypeId = typeId >= LAST_MOUNT_TYPE_ID ? FIRST_MOUNT_TYPE_ID : typeId + 1;
        const rows = [{ kind: "npc", id: typeId, baseId: type.id, fields: { widthScale: scale, heightScale: scale } }];
        appendCustomDefinitions(rows);
        // WebGPU builds poses in workers, which keep their own copy of the definitions.
        this.client.workerPool?.runAll((worker: any) => worker.setCustomContent({
            gamemodeId: "mount", datasets: [{ key: "customDefinitionsAppend", rows }],
        })).catch((error: unknown) => console.warn("[mount] worker definitions failed", error));
        const hover = hoverSeqId >= 0 ? hoverSeqId : type.idleSeqId ?? -1;
        const fly = flySeqId >= 0 ? flySeqId : type.walkSeqId >= 0 ? type.walkSeqId : hover;
        const length = Math.max(maxX - minX, maxZ - minZ) * scale / TILE;
        const mount: Mount = { npcId, typeId, size, hover, fly, saddle: 0.6 * height * scale / TILE,
            centreX: 0, centreZ: 0, reach: MOUTH_REACH_SHARE * length, definitionKey: getCustomDefinitionKey() };
        mount.saddle = this.saddleAt(mount, hover, 0) ?? mount.saddle;
        // Measured once, hovering: the creature shouldn't slide about under the rider as it flaps.
        let centre: { x: number; z: number } | undefined;
        try { const model = this.posed(typeId, hover, 0); centre = model && bodyCentre(model); } catch {}
        mount.centreX = centre?.x ?? 0;
        mount.centreZ = centre?.z ?? 0;
        return mount;
    }
}
