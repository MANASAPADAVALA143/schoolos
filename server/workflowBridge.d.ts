export declare const VALID_WORKFLOW_CODES: readonly ["WF01", "WF02", "WF03", "WF04", "WF05", "WF06", "WF07", "WF08"];
export type WorkflowCode = (typeof VALID_WORKFLOW_CODES)[number];
export declare const DEFAULT_N8N_BASE_URL = "https://manasapadavala.app.n8n.cloud/webhook/schoolos";
export declare const DEFAULT_SCHOOL_UUID = "8093153e-ab14-4768-a208-09722707e4e1";
export interface BridgeTriggerInput {
    workflow_code?: string;
    payload?: Record<string, unknown>;
}
export interface BridgeTriggerResponse {
    statusCode: number;
    body: {
        accepted?: boolean;
        run_id: string;
        batch_id: string;
        school_id: string;
        idempotency_key: string;
        workflow_code: WorkflowCode | string;
        status: 'queued' | 'accepted' | 'failed';
        n8n_status?: number;
        data?: unknown;
        error?: string;
    };
}
export declare function isValidWorkflowCode(code: unknown): code is WorkflowCode;
export declare function dispatchWorkflowWebhook(input: BridgeTriggerInput, options?: {
    n8nBaseUrl?: string;
    defaultSchoolId?: string;
    webhookSecret?: string;
}): Promise<BridgeTriggerResponse>;
