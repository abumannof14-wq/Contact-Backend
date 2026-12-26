"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizePhone = normalizePhone;
exports.phoneCandidates = phoneCandidates;
function normalizePhone(phone) {
    return `+${phone.replace(/\D/g, "")}`;
}
function phoneCandidates(phone) {
    const normalized = normalizePhone(phone);
    return [normalized, normalized.slice(1)];
}
