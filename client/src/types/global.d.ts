export {};

declare global {
    function route(): { current: (name?: string) => boolean };
    function route(name: string, params?: unknown, absolute?: boolean): string;
}
