export function normalizePhone(phone: string): string {
    return `+${phone.replace(/\D/g, "")}`;
}

export function phoneCandidates(phone: string): string[] {
    const normalized = normalizePhone(phone);
    return [normalized, normalized.slice(1)];
}
