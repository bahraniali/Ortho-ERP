/**
 * Who a person is at ORTHO Lab: a lab doctor, a secretary of one or more lab doctors, or neither.
 * Asked once, when someone signs in here through Ortho Core and has no user in the clinic yet
 * (multiClinic/labArrival.ts, decisions/0035).
 *
 * The lab's side is `POST /api/clinic/v1/people/lookup` (contract in docs/lab-api.md, section
 * «people/lookup»). It is signed like every clinic call (HS256 with LAB_SECRET) but carries no
 * clinic or doctor claims: the person has no clinic yet, and the lab must not create a doctor row
 * just because someone asked (its usual middleware does, `ensureClinicDoctor`).
 *
 * Guarantees: only the person's own Core `sub` and verified mobiles are sent; the answer is read
 * strictly (anything malformed counts as "not at the lab"). Never: create anything at the lab,
 * or tell the browser what the lab said about anyone else.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { LabUnavailable } from './client.js';
import { fakeLabPeople } from './fake/people.js';

/** A lab doctor account, as the lab identifies it. `mobile` is the number the lab keys the doctor on. */
export interface LabDoctor {
    labDoctorId: number;
    mobile: string;
    name: string;
}

/** What the lab knows about one person. Both empty: not a lab doctor or secretary. */
export interface LabPerson {
    /** Set when the person is themselves a lab doctor (an active one). */
    doctor: LabDoctor | null;
    /** The active lab doctors this person is a secretary of. */
    secretaryOf: LabDoctor[];
}

/** The question: the person Core vouched for. */
export interface LabLookup {
    sub: string;
    mobiles: string[];
}

export const NOT_AT_LAB: LabPerson = { doctor: null, secretaryOf: [] };

const LOOKUP_TTL_SECONDS = 60;
const b64 = (s: string) => Buffer.from(s).toString('base64url');

/**
 * The bearer token for /people/lookup: HS256 like signLabToken, with `aud: 'people.lookup'` so the
 * lab can tell it apart from a clinic call (which must name a clinic and a doctor).
 */
export function signLookupToken(q: LabLookup, secret: string, now = Math.floor(Date.now() / 1000)): string {
    const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64(JSON.stringify({ iss: 'ortho-clinic', aud: 'people.lookup', sub: q.sub, mobiles: q.mobiles, iat: now, exp: now + LOOKUP_TTL_SECONDS }));
    return `${head}.${body}.${crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')}`;
}

/**
 * Ask the lab who this person is. `LAB_DRIVER=off`: nobody is at the lab. Throws LabUnavailable
 * when the lab cannot be reached or answers with an error (the caller then takes the ordinary
 * «ساخت مطب» path). No side effects here or at the lab.
 */
export async function lookUpLabPerson(q: LabLookup): Promise<LabPerson> {
    if (config.lab.driver === 'fake') return fakeLabPeople.lookup(q);
    if (config.lab.driver !== 'http') return NOT_AT_LAB;
    let res: Response;
    try {
        res = await fetch(`${config.lab.url}/api/clinic/v1/people/lookup`, {
            method: 'POST',
            headers: { authorization: `Bearer ${signLookupToken(q, config.lab.secret)}`, 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ sub: q.sub, mobiles: q.mobiles }),
            signal: AbortSignal.timeout(8_000),
        });
    } catch {
        throw new LabUnavailable();
    }
    // A lab that does not have the endpoint yet answers 404: nobody is a lab doctor until it does.
    if (res.status === 404) return NOT_AT_LAB;
    if (!res.ok) throw new LabUnavailable();
    return parseLabPerson(await res.json().catch(() => null));
}

/**
 * The lab's answer, read strictly. The doctor's mobile may differ from the person's numbers in Core
 * when the lab matched them by their Core `sub` (the lab signs its doctors in through Core too);
 * the signed answer is trusted for that, since the lab is where the doctor's cases live.
 */
export function parseLabPerson(raw: unknown): LabPerson {
    if (!raw || typeof raw !== 'object') return NOT_AT_LAB;
    const r = raw as { doctor?: unknown; secretary_of?: unknown };
    const doctor = toDoctor(r.doctor);
    const secretaryOf = Array.isArray(r.secretary_of) ? r.secretary_of.map(toDoctor).filter((d): d is LabDoctor => d !== null) : [];
    return { doctor, secretaryOf };
}

function toDoctor(raw: unknown): LabDoctor | null {
    if (!raw || typeof raw !== 'object') return null;
    const d = raw as { lab_doctor_id?: unknown; mobile?: unknown; name?: unknown; active?: unknown };
    const id = Number(d.lab_doctor_id);
    if (!Number.isInteger(id) || id <= 0 || typeof d.mobile !== 'string' || !/^09\d{9}$/.test(d.mobile) || d.active === false) return null;
    const name = typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 120) : 'پزشک';
    return { labDoctorId: id, mobile: d.mobile, name };
}
