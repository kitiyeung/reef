// Sends frames to the Bar, only what changed, one request at a time.
import { device } from "@shared/device";

/** One element as POST /api/display/draw takes it. */
export type Element = Record<string, unknown> & { id: string };

export interface Screen {
  /** Shows exactly these elements. Never throws; a request made while one is running is folded into the next. */
  draw(elements: Element[]): Promise<void>;
  /** Forgets what was sent, so the next draw sends everything again. */
  forget(): void;
}

export function createScreen(app: string, report: (err: unknown) => void): Screen {
  let shown = new Map<string, string>();
  let running = false;
  let pending: Element[] | null = null;
  /** Bumped by forget(), so a frame in flight then doesn't record what it sent over a cleared screen. */
  let generation = 0;

  const send = (elements: Element[]) => device.DisplayDraw({ application_name: app, priority: 50, elements });

  async function once(elements: Element[]): Promise<void> {
    const started = generation;
    // Each element is serialised once per frame; the same strings become what was shown.
    const next = new Map<string, string>();
    const changed: Element[] = [];
    for (const e of elements) {
      const json = JSON.stringify(e);
      next.set(e.id, json);
      if (shown.get(e.id) !== json) changed.push(e);
    }
    const gone: string[] = [];
    shown.forEach((_v, id) => {
      if (!next.has(id)) gone.push(id);
    });
    try {
      if (gone.length > 0) await device.DisplayClear({ application_name: app, element_ids: gone });
      if (changed.length > 0) await send(changed);
    } catch (err) {
      // A delete of an id that is already gone fails as a whole, and an id can't change type: start from nothing.
      report(err);
      shown.clear();
      await device.DisplayClear({ application_name: app });
      if (elements.length > 0) await send(elements);
    }
    if (started === generation) shown = next;
  }

  return {
    async draw(elements: Element[]): Promise<void> {
      pending = elements;
      if (running) return;
      running = true;
      while (pending) {
        const now = pending;
        pending = null;
        await once(now).catch(report);
      }
      running = false;
    },
    forget(): void {
      generation++;
      shown.clear();
    },
  };
}
