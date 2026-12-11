import { ConfigGroup, ConfigItem } from "@runelite/client/config/ConfigItem";

export const MountConfig = ConfigGroup("mount", {
    altitude: ConfigItem({
        name: "Flying height",
        description: "How many tiles above the ground the mount flies.",
        position: 0,
        range: { min: 0, max: 40 },
        default: 8,
    }),
    size: ConfigItem({
        name: "Mount size",
        description: "How big the creature is drawn, in percent of the usual mount size.",
        position: 1,
        range: { min: 25, max: 400 },
        default: 100,
    }),
    seat: ConfigItem({
        name: "Seat height",
        description: "Moves the rider up or down from the seat found on the creature's back (world units, 128 a tile).",
        position: 2,
        range: { min: -300, max: 300 },
        default: 0,
    }),
});
