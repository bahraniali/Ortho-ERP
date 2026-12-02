/** Types of the bridge's exports, for the clinic server's tests that run it (decisions/0116). */
export interface BridgeConfig { server: string; key: string; poll_ms?: number; pos?: { driver: string; options?: Record<string, unknown> }; folder?: { path: string; settle_ms?: number }; attendance?: { driver?: string; options?: Record<string, unknown>; every_ms?: number; first_days?: number; state?: string } }
export interface PosAnswer { status: 'paid' | 'failed'; reference?: string | null; terminal?: string | null; card_last4?: string | null; failure?: string | null }
export interface PosDriver { charge(amountRials: number): Promise<PosAnswer> }
export function loadConfig(file: string, env?: Record<string, string | undefined>): BridgeConfig;
export function call(config: BridgeConfig, method: string, apiPath: string, body?: unknown): Promise<any>;
/** A driver by name: a card reader's (`charge`) or an attendance device's (`readPunches`); the caller knows which it loaded. */
export function loadDriver<D = PosDriver>(name: string, options?: Record<string, unknown>): Promise<D>;
export function posOnce(config: BridgeConfig, driver: PosDriver, opts?: { retries?: number; wait?: (ms: number) => Promise<void> }): Promise<({ id: number } & PosAnswer) | null>;
export function sendFile(config: BridgeConfig, apiPath: string, bytes: Buffer, name: string): Promise<any>;
export function folderOnce(config: BridgeConfig, opts?: { now?: number }): Promise<Array<{ name: string; status: 'added'; id: number } | { name: string; status: 'refused'; reason: string }>>;
export interface AttendanceDriver { readPunches(): Promise<Array<{ user: string; time: string }>> }
export function attendanceOnce(config: BridgeConfig, driver: AttendanceDriver): Promise<{ sent: number; added: number; status: string }>;
