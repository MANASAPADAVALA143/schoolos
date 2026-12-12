var __assign = (this && this.__assign) || function () {
    __assign = Object.assign || function(t) {
        for (var s, i = 1, n = arguments.length; i < n; i++) {
            s = arguments[i];
            for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p))
                t[p] = s[p];
        }
        return t;
    };
    return __assign.apply(this, arguments);
};
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __generator = (this && this.__generator) || function (thisArg, body) {
    var _ = { label: 0, sent: function() { if (t[0] & 1) throw t[1]; return t[1]; }, trys: [], ops: [] }, f, y, t, g = Object.create((typeof Iterator === "function" ? Iterator : Object).prototype);
    return g.next = verb(0), g["throw"] = verb(1), g["return"] = verb(2), typeof Symbol === "function" && (g[Symbol.iterator] = function() { return this; }), g;
    function verb(n) { return function (v) { return step([n, v]); }; }
    function step(op) {
        if (f) throw new TypeError("Generator is already executing.");
        while (g && (g = 0, op[0] && (_ = 0)), _) try {
            if (f = 1, y && (t = op[0] & 2 ? y["return"] : op[0] ? y["throw"] || ((t = y["return"]) && t.call(y), 0) : y.next) && !(t = t.call(y, op[1])).done) return t;
            if (y = 0, t) op = [op[0] & 2, t.value];
            switch (op[0]) {
                case 0: case 1: t = op; break;
                case 4: _.label++; return { value: op[1], done: false };
                case 5: _.label++; y = op[1]; op = [0]; continue;
                case 7: op = _.ops.pop(); _.trys.pop(); continue;
                default:
                    if (!(t = _.trys, t = t.length > 0 && t[t.length - 1]) && (op[0] === 6 || op[0] === 2)) { _ = 0; continue; }
                    if (op[0] === 3 && (!t || (op[1] > t[0] && op[1] < t[3]))) { _.label = op[1]; break; }
                    if (op[0] === 6 && _.label < t[1]) { _.label = t[1]; t = op; break; }
                    if (t && _.label < t[2]) { _.label = t[2]; _.ops.push(op); break; }
                    if (t[2]) _.ops.pop();
                    _.trys.pop(); continue;
            }
            op = body.call(thisArg, _);
        } catch (e) { op = [6, e]; y = 0; } finally { f = t = 0; }
        if (op[0] & 5) throw op[1]; return { value: op[0] ? op[1] : void 0, done: true };
    }
};
export var VALID_WORKFLOW_CODES = [
    'WF01',
    'WF02',
    'WF03',
    'WF04',
    'WF05',
    'WF06',
    'WF07',
    'WF08',
];
export var DEFAULT_N8N_BASE_URL = 'https://manasapadavala.app.n8n.cloud/webhook/schoolos';
export var DEFAULT_SCHOOL_UUID = '8093153e-ab14-4768-a208-09722707e4e1';
export function isValidWorkflowCode(code) {
    return typeof code === 'string' && VALID_WORKFLOW_CODES.includes(code);
}
export function dispatchWorkflowWebhook(input, options) {
    return __awaiter(this, void 0, void 0, function () {
        var workflowCode, rawPayload, runId, batchId, defaultSchool, schoolId, idempotencyKey, baseUrl, targetUrl, forwardedBody, headers, response, text, parsed, parsedObj, errMsg, err_1, message;
        return __generator(this, function (_a) {
            switch (_a.label) {
                case 0:
                    workflowCode = input.workflow_code;
                    rawPayload = input.payload && typeof input.payload === 'object' ? input.payload : {};
                    runId = typeof rawPayload.run_id === 'string' && rawPayload.run_id.trim().length > 0
                        ? rawPayload.run_id.trim()
                        : crypto.randomUUID();
                    batchId = typeof rawPayload.batch_id === 'string' && rawPayload.batch_id.trim().length > 0
                        ? rawPayload.batch_id.trim()
                        : "".concat(String(workflowCode || 'WF'), "-").concat(Date.now());
                    defaultSchool = (options === null || options === void 0 ? void 0 : options.defaultSchoolId) || DEFAULT_SCHOOL_UUID;
                    schoolId = typeof rawPayload.school_id === 'string' && rawPayload.school_id.trim().length > 0
                        ? rawPayload.school_id.trim()
                        : defaultSchool;
                    if (!isValidWorkflowCode(workflowCode)) {
                        return [2 /*return*/, {
                                statusCode: 400,
                                body: {
                                    run_id: runId,
                                    batch_id: batchId,
                                    school_id: schoolId,
                                    idempotency_key: "invalid-".concat(runId),
                                    workflow_code: String(workflowCode !== null && workflowCode !== void 0 ? workflowCode : ''),
                                    status: 'failed',
                                    error: "Invalid workflow_code \"".concat(String(workflowCode !== null && workflowCode !== void 0 ? workflowCode : ''), "\". Expected one of WF01..WF08."),
                                },
                            }];
                    }
                    idempotencyKey = typeof rawPayload.idempotency_key === 'string' && rawPayload.idempotency_key.trim().length > 0
                        ? rawPayload.idempotency_key.trim()
                        : "".concat(workflowCode.toLowerCase(), "-").concat(crypto.randomUUID());
                    baseUrl = ((options === null || options === void 0 ? void 0 : options.n8nBaseUrl) || DEFAULT_N8N_BASE_URL).replace(/\/+$/, '');
                    targetUrl = "".concat(baseUrl, "/").concat(workflowCode);
                    forwardedBody = __assign(__assign({}, rawPayload), { run_id: runId, batch_id: batchId, school_id: schoolId, idempotency_key: idempotencyKey });
                    headers = {
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                    };
                    if (options === null || options === void 0 ? void 0 : options.webhookSecret) {
                        headers['X-Webhook-Secret'] = options.webhookSecret;
                    }
                    _a.label = 1;
                case 1:
                    _a.trys.push([1, 4, , 5]);
                    return [4 /*yield*/, fetch(targetUrl, {
                            method: 'POST',
                            headers: headers,
                            body: JSON.stringify(forwardedBody),
                        })];
                case 2:
                    response = _a.sent();
                    return [4 /*yield*/, response.text()];
                case 3:
                    text = _a.sent();
                    parsed = null;
                    if (text) {
                        try {
                            parsed = JSON.parse(text);
                        }
                        catch (_b) {
                            parsed = { raw: text };
                        }
                    }
                    if (!response.ok) {
                        parsedObj = parsed && typeof parsed === 'object'
                            ? parsed
                            : null;
                        errMsg = (typeof (parsedObj === null || parsedObj === void 0 ? void 0 : parsedObj.error) === 'string' && parsedObj.error.trim()) ||
                            (typeof (parsedObj === null || parsedObj === void 0 ? void 0 : parsedObj.message) === 'string' && parsedObj.message.trim()) ||
                            "n8n webhook ".concat(workflowCode, " returned HTTP ").concat(response.status);
                        return [2 /*return*/, {
                                statusCode: response.status >= 400 && response.status < 600 ? response.status : 502,
                                body: {
                                    run_id: runId,
                                    batch_id: batchId,
                                    school_id: schoolId,
                                    idempotency_key: idempotencyKey,
                                    workflow_code: workflowCode,
                                    status: 'failed',
                                    n8n_status: response.status,
                                    data: parsed,
                                    error: errMsg,
                                },
                            }];
                    }
                    return [2 /*return*/, {
                            statusCode: 202,
                            body: {
                                accepted: true,
                                run_id: runId,
                                batch_id: batchId,
                                school_id: schoolId,
                                idempotency_key: idempotencyKey,
                                workflow_code: workflowCode,
                                status: 'queued',
                                n8n_status: response.status,
                                data: parsed,
                            },
                        }];
                case 4:
                    err_1 = _a.sent();
                    message = err_1 instanceof Error ? err_1.message : 'Network error reaching n8n webhook endpoint';
                    return [2 /*return*/, {
                            statusCode: 502,
                            body: {
                                run_id: runId,
                                batch_id: batchId,
                                school_id: schoolId,
                                idempotency_key: idempotencyKey,
                                workflow_code: workflowCode,
                                status: 'failed',
                                error: "Webhook bridge failed for ".concat(workflowCode, ": ").concat(message),
                            },
                        }];
                case 5: return [2 /*return*/];
            }
        });
    });
}
