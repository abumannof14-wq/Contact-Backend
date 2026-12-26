"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getEskizToken = getEskizToken;
exports.sendEskizSms = sendEskizSms;
const apiBaseUrl = "https://notify.eskiz.uz/api";
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
async function readResponse(response) {
    let payload;
    try {
        payload = await response.json();
    }
    catch {
        throw new Error("Eskiz noto‘g‘ri javob qaytardi.");
    }
    if (!isRecord(payload)) {
        throw new Error("Eskiz javob formati noto‘g‘ri.");
    }
    if (!response.ok) {
        const message = typeof payload.message === "string" ? payload.message : "Eskiz so‘rovni rad etdi.";
        throw new Error(`Eskiz xatosi (${response.status}): ${message}`);
    }
    return payload;
}
async function getEskizToken(email, password) {
    const body = new FormData();
    body.set("email", email);
    body.set("password", password);
    const response = await fetch(`${apiBaseUrl}/auth/login`, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(15000),
    });
    const payload = await readResponse(response);
    if (!isRecord(payload.data) || typeof payload.data.token !== "string" || !payload.data.token) {
        throw new Error("Eskiz token bermadi. Hisob ma’lumotlarini tekshiring.");
    }
    return payload.data.token;
}
async function sendEskizSms(token, phone, message, sender) {
    const body = new FormData();
    body.set("mobile_phone", phone);
    body.set("message", message);
    body.set("from", sender);
    const response = await fetch(`${apiBaseUrl}/message/sms/send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body,
        signal: AbortSignal.timeout(15000),
    });
    const payload = await readResponse(response);
    if (typeof payload.status === "string" && payload.status !== "waiting" && payload.status !== "success") {
        throw new Error(typeof payload.message === "string" ? payload.message : "Eskiz SMS’ni qabul qilmadi.");
    }
    return typeof payload.id === "string" ? payload.id : undefined;
}
