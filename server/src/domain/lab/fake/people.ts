/**
 * The fake lab's `/people/lookup` (decisions/0035): lab doctors and their secretaries, seeded by
 * tests. Reads like the real endpoint: by the person's mobiles (the lab's Core link by `sub` is
 * modelled by `sub` on a seeded person). Never imported from fake/index.ts' feature list: the
 * lookup has no clinic actor, so people.ts calls it directly.
 */
import { LabUnavailable } from '../client.js';
import type { LabDoctor, LabLookup, LabPerson } from '../people.js';
import { fakeLab } from './instance.js';

interface Seeded {
    doctors: Array<LabDoctor & { sub?: string }>;
    secretaries: Array<{ mobile: string; sub?: string; doctorIds: number[] }>;
    calls: number;
    down: boolean;
}

const state = () => fakeLab.state<Seeded>('people', () => ({ doctors: [], secretaries: [], calls: 0, down: false }));

export const fakeLabPeople = {
    /** A lab doctor; returns their lab doctor id. */
    addDoctor(mobile: string, name: string, sub?: string): number {
        const s = state();
        const labDoctorId = 1000 + s.doctors.length + 1;
        s.doctors.push({ labDoctorId, mobile, name, sub });
        return labDoctorId;
    },
    /** A secretary of the given lab doctors. */
    addSecretary(mobile: string, doctorIds: number[], sub?: string): void {
        state().secretaries.push({ mobile, sub, doctorIds });
    },
    /** Make every lookup fail as if the lab were unreachable. */
    setDown(down: boolean): void {
        state().down = down;
    },
    calls: () => state().calls,
    async lookup(q: LabLookup): Promise<LabPerson> {
        const s = state();
        s.calls++;
        if (s.down) throw new LabUnavailable();
        const mine = (p: { mobile: string; sub?: string }) => (p.sub !== undefined && p.sub === q.sub) || q.mobiles.includes(p.mobile);
        const doctor = s.doctors.find(mine) ?? null;
        const sec = s.secretaries.find(mine);
        const secretaryOf = sec ? s.doctors.filter((d) => sec.doctorIds.includes(d.labDoctorId)) : [];
        const strip = (d: LabDoctor & { sub?: string }): LabDoctor => ({ labDoctorId: d.labDoctorId, mobile: d.mobile, name: d.name });
        return { doctor: doctor ? strip(doctor) : null, secretaryOf: secretaryOf.map(strip) };
    },
};
