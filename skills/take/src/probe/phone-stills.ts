import fs from 'node:fs';
import path from 'node:path';
import { phoneStills, type PhoneView } from '../compose/compose.ts';
import type { EventLog } from '../drivers/web/events.ts';
import { KEYBOARD_SLIDE } from '../drivers/web/pacing.ts';
import type { Take } from '../take/format.ts';
import type { ProbeShot } from './probe.ts';

export interface PhoneStill extends PhoneView {
  file: string;
  lift: number;
}

export interface Stood {
  frame: number;
  picture: string;
}

const FOCUS_NOTICED = 3;
export const PHONE_SETTLE = KEYBOARD_SLIDE + FOCUS_NOTICED;
const STAND = 30;
const TYPED_AT = 10;

function standingLog(log: EventLog, stood: Stood[]): EventLog {
  const seen = <T>(changes: readonly [number, T][] | undefined, otherwise: T) =>
    stood.map(({ frame }, i): [number, T] => [i * STAND, changes?.findLast(([at]) => at <= frame)?.[1] ?? otherwise]);
  const keys = stood.flatMap(({ frame }, i) =>
    log.events.filter((e) => e.type === 'key' && e.frame <= frame && e.frame > (stood[i - 1]?.frame ?? -1)).map((e) => ({ ...e, frame: i * STAND + TYPED_AT })));
  const keyboard = seen(log.keyboard?.length ? [[-1, null], ...log.keyboard] : undefined, null);
  return {
    ...log,
    frames: stood.length * STAND,
    pointer: stood.flatMap(() => Array<[number, number]>(STAND).fill([0, 0])),
    events: keys,
    steps: [],
    loop: 'none',
    carets: seen(log.carets, null),
    ...(log.keyboard ? { keyboard: keyboard.filter(([, up], i) => JSON.stringify(up) !== JSON.stringify(keyboard[i - 1]?.[1] ?? null)) } : {}),
    ...(log.tops?.length ? { tops: seen(log.tops, log.tops[0][1]), edges: seen(log.edges, log.edges![0][1]), folds: seen(log.folds, 0) } : {}),
    ...(log.backs ? { backs: seen(log.backs, false) } : {}),
    ...(log.urls ? { urls: seen(log.urls, log.url) } : {}),
  };
}

export async function drawPhones({ take, log, dir, stood }: { take: Take; log: EventLog; dir: string; stood: Stood[] }, shots: ProbeShot[]): Promise<void> {
  const { view, stills } = await phoneStills({
    log: standingLog(log, stood),
    dir,
    pictures: stood.flatMap(({ picture }) => Array<string>(STAND).fill(picture)),
    at: stood.map((_, i) => (i + 1) * STAND - 1),
    themeName: take.theme,
    appearance: take.target.appearance,
  });
  stills.forEach(({ jpeg, lift }, i) => {
    const file = shots[i].file.replace(/\.png$/, '.phone.jpg');
    fs.writeFileSync(path.join(dir, file), jpeg);
    shots[i].phone = { file, lift, ...view };
  });
}
