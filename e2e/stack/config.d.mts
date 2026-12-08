export declare const PG_PORT: number
export declare const PGRST_PORT: number
export declare const FN_PORT: number
export declare const GATEWAY_PORT: number
export declare const APP_PORT: number
export declare const SUPABASE_URL: string
export declare const APP_URL: string
export declare const JWT_SECRET: string
export declare function signJwt(payload: Record<string, unknown>, secret?: string): string
export declare function verifyJwt(token: string, secret?: string): Record<string, unknown> | null
export declare const ANON_KEY: string
export declare const SERVICE_ROLE_KEY: string
export declare const ADMIN_EMAIL: string
export declare const ADMIN_PASSWORD: string
export declare const DEMO_EMAIL: string
export declare const DEMO_PASSWORD: string
export declare const DEMO_COMPANY_ID: string
