/**
 * The two errors the HTTP layer turns into answers: ValidationError (field messages, shown beside the fields or as
 * 422 JSON) and HttpError (a status with an optional message).
 * Never: put a patient's data in an error message; messages reach the browser and the log.
 */
/** Field-keyed validation failure; rendered as Inertia errors (or 422 JSON for API calls). */
export class ValidationError extends Error {
    constructor(public readonly errors: Record<string, string>) {
        super(Object.values(errors)[0] ?? 'Validation failed');
    }

    static of(field: string, message: string): ValidationError {
        return new ValidationError({ [field]: message });
    }
}

export class HttpError extends Error {
    constructor(public readonly status: number, message?: string) {
        super(message ?? String(status));
    }
}
