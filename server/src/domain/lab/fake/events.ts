/**
 * The fake lab's event bus: what the real lab streams on `/events`. Feature fakes emit here when a
 * message is posted, an incident changes or photos arrive; `labStream` in fake mode replays the
 * buffer after `after` and then follows live events. Reset together with the fake state.
 */
import { EventEmitter } from 'node:events';

/** One event as the lab streams it on `/events`. */
export interface FakeEvent {
    id: number;
    type: 'message' | 'incident' | 'photos' | 'wear';
    clinicId: number;
    data: Record<string, unknown>;
}

class FakeEvents extends EventEmitter {
    private buffer: FakeEvent[] = [];
    private seq = 0;

    publish(type: FakeEvent['type'], clinicId: number, data: Record<string, unknown>): FakeEvent {
        const ev: FakeEvent = { id: ++this.seq, type, clinicId, data: { ...data, id: this.seq } };
        this.buffer.push(ev);
        if (this.buffer.length > 500) this.buffer.shift();
        this.emit('event', ev);
        return ev;
    }

    since(clinicId: number, after: number): FakeEvent[] {
        return this.buffer.filter((e) => e.clinicId === clinicId && e.id > after);
    }

    reset(): void {
        this.buffer = [];
        this.seq = 0;
    }
}

export const fakeEvents = new FakeEvents();

/** A fake handler's answer for a file route: `labBinary` serves it as-is. */
export class FakeBinary {
    constructor(
        public readonly body: Buffer,
        public readonly contentType: string,
        public readonly filename?: string,
    ) {}
}

/** One SSE frame as the lab writes it. */
export const sseFrame = (e: FakeEvent) => `id: ${e.id}\nevent: ${e.type}\ndata: ${JSON.stringify({ account_id: null, ...e.data })}\n\n`;
