import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import cors from "cors";
import express, { type RequestHandler } from "express";
import multer from "multer";
import mongoose from "mongoose";
import { TelegramError } from "telegraf";
import { config } from "./config/config";
import bot from "./bot/bot";
import Contact from "./model/Contact";
import SmsFile from "./model/SmsFile";
import User from "./model/Users";
import dns from "node:dns";
import { normalizePhone, phoneCandidates } from "./utils/phone";
import { getEskizToken, sendEskizSms } from "./services/eskiz";

dns.setServers(["1.1.1.1", "8.8.8.8"]);

function verifyTelegramInitData(initData: string): number | undefined {
    const botToken = config.tgToken;
    if (!botToken) throw new Error("TELEGRAM_TOKEN_BOT .env faylida berilmagan");

    const reject = (reason: string): undefined => {
        console.warn(`Telegram initData rad etildi: ${reason}`);
        return undefined;
    };

    const parameters = new URLSearchParams(initData);
    const hash = parameters.get("hash");
    const authDate = Number(parameters.get("auth_date"));
    const userData = parameters.get("user");

    if (!hash || !/^[a-f\d]{64}$/i.test(hash) || !userData || !Number.isInteger(authDate)) {
        return reject("majburiy maydon yetishmaydi yoki noto‘g‘ri");
    }

    const currentTime = Math.floor(Date.now() / 1000);
    if (authDate > currentTime + 30) return reject("auth_date kelajak vaqtini ko‘rsatmoqda");
    if (currentTime - authDate > 86400) return reject("auth_date 24 soatdan eski");

    const entries = [...parameters.entries()].filter(([key]) => key !== "hash");
    if (new Set(entries.map(([key]) => key)).size !== entries.length) {
        return reject("takrorlangan maydonlar bor");
    }

    const dataCheckString = entries
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n");
    const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
    const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest();
    const providedHash = Buffer.from(hash, "hex");

    if (providedHash.length !== expectedHash.length || !timingSafeEqual(providedHash, expectedHash)) {
        return reject("imzo mos kelmadi (token yoki initData manbasini tekshiring)");
    }

    let user: unknown;
    try {
        user = JSON.parse(userData);
    } catch {
        return reject("user maydoni JSON emas");
    }

    if (
        typeof user !== "object" ||
        user === null ||
        !("id" in user) ||
        typeof user.id !== "number" ||
        !Number.isSafeInteger(user.id)
    ) {
        return reject("user ID yaroqsiz");
    }
    return user.id;
}

function getTelegramUserId(req: express.Request, res: express.Response): number | undefined {
    const authorization = req.header("authorization");
    if (!authorization?.startsWith("tma ")) {
        res.status(401).json({ message: "Telegram Mini App orqali kiring." });
        return undefined;
    }

    const telegramId = verifyTelegramInitData(authorization.slice(4));
    if (telegramId === undefined) {
        res.status(401).json({
            message: "Telegram tasdiqlash ma’lumoti yaroqsiz yoki muddati o‘tgan. Mini App’ni Telegram ichida qayta oching. Xato qolsa, backenddagi TELEGRAM_TOKEN_BOT sozlamasini tekshiring.",
        });
        return undefined;
    }

    return telegramId;
}

const requireAdmin: RequestHandler = async (req, res, next) => {
    try {
        const telegramId = getTelegramUserId(req, res);
        if (telegramId === undefined) return;

        const admin = await User.findOne({ telegramId, role: "admin" }).select("_id").lean();
        if (!admin) {
            res.status(403).json({ message: "Bu amal faqat admin uchun." });
            return;
        }

        next();
    } catch (error) {
        next(error);
    }
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDuplicateKeyError(error: unknown): boolean {
    return isRecord(error) && error.code === 11000;
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

class TelegramUserUnavailableError extends Error {}

async function getTelegramProfilePhoto(telegramId: number): Promise<string | undefined> {
    let profilePhotos;
    try {
        const chat = await bot.telegram.getChat(telegramId);
        if (chat.type !== "private") {
            throw new TelegramUserUnavailableError("Telegram ID shaxsiy foydalanuvchiga tegishli emas.");
        }
        profilePhotos = await bot.telegram.getUserProfilePhotos(telegramId, 0, 1);
    } catch (error) {
        if (error instanceof TelegramUserUnavailableError) throw error;
        if (error instanceof TelegramError && error.code === 400) {
            throw new TelegramUserUnavailableError(
                "Telegram ID topilmadi yoki foydalanuvchi botni hali ishga tushirmagan.",
            );
        }
        throw error;
    }

    const sizes = profilePhotos.photos[0];
    const largestPhoto = sizes?.[sizes.length - 1];
    if (!largestPhoto) return undefined;

    const fileUrl = await bot.telegram.getFileLink(largestPhoto.file_id);
    const response = await fetch(fileUrl, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) {
        throw new Error("Telegram profil rasmini yuklab bo‘lmadi.");
    }

    const contentType = response.headers.get("content-type")?.split(";")[0] || "image/jpeg";
    if (!contentType.startsWith("image/")) {
        throw new Error("Telegram profil rasmi noto‘g‘ri formatda.");
    }

    const declaredSize = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredSize) && declaredSize > 2500000) {
        throw new Error("Telegram profil rasmi hajmi juda katta.");
    }
    const image = Buffer.from(await response.arrayBuffer());
    if (image.length > 2500000) {
        throw new Error("Telegram profil rasmi hajmi juda katta.");
    }

    return `data:${contentType};base64,${image.toString("base64")}`;
}

async function main() {
    if (!config.mongoDB_url) {
        throw new Error("MONGO_URL .env faylida berilmagan");
    }

    await mongoose.connect(config.mongoDB_url);
    console.log("✅ MongoDB ulandi");
    await SmsFile.createIndexes();

    const app = express();
    const allowedOrigins = new Set([
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]);
    if (config.webApp) allowedOrigins.add(new URL(config.webApp).origin);

    app.use(cors({
        origin(origin, callback) {
            if (!origin || allowedOrigins.has(origin)) {
                callback(null, true);
                return;
            }
            callback(new Error("Origin is not allowed"));
        },
    }));
    app.use(express.json({ limit: "16kb" }));

    app.get("/api/shared-files/:token", async (req, res, next) => {
        if (!/^[a-f\d]{64}$/i.test(req.params.token)) {
            res.status(404).end();
            return;
        }

        try {
            const file = await SmsFile.findOne({
                token: req.params.token,
                expiresAt: { $gt: new Date() },
            }).lean();
            if (!file) {
                res.status(404).end();
                return;
            }

            res.setHeader("Content-Type", "application/octet-stream");
            res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
            res.setHeader("Cache-Control", "private, no-store");
            res.setHeader("X-Content-Type-Options", "nosniff");
            res.send(file.data);
        } catch (error) {
            next(error);
        }
    });

    app.get("/api/me", async (req, res, next) => {
        try {
            const telegramId = getTelegramUserId(req, res);
            if (telegramId === undefined) return;

            const user = await User.findOne({ telegramId, role: "user" }).select("phone").lean();
            if (!user) {
                res.status(403).json({
                    message: "Telegram raqamingiz administrator qo‘shgan kontakt bilan mos emas.",
                });
                return;
            }

            const contact = await Contact.findOne({
                phone: { $in: phoneCandidates(user.phone) },
            }).lean();
            if (!contact) {
                res.status(404).json({ message: "Kontakt ma’lumotlari topilmadi." });
                return;
            }

            res.json({
                id: contact._id.toString(),
                name: contact.name,
                phone: contact.phone,
                bio: contact.bio,
                category: contact.category || "Umumiy",
                telegramId: contact.telegramId,
                photo: contact.photo,
            });
        } catch (error) {
            next(error);
        }
    });

    app.get("/api/users", requireAdmin, async (_req, res, next) => {
        try {
            const contacts = await Contact.find().sort({ createdAt: -1 }).lean();
            res.json(contacts.map((contact) => ({
                id: contact._id.toString(),
                name: contact.name,
                phone: contact.phone,
                bio: contact.bio,
                category: contact.category || "Umumiy",
                telegramId: contact.telegramId,
                photo: contact.photo,
            })));
        } catch (error) {
            next(error);
        }
    });

    app.post("/api/users/sms-broadcast", requireAdmin, upload.single("file"), async (req, res, next) => {
        let contactIds: unknown;
        try {
            contactIds = JSON.parse(typeof req.body.contactIds === "string" ? req.body.contactIds : "");
        } catch {
            res.status(400).json({ message: "Qabul qiluvchilar ro‘yxati noto‘g‘ri." });
            return;
        }
        if (
            !Array.isArray(contactIds) ||
            contactIds.length < 1 ||
            contactIds.length > 50 ||
            !contactIds.every((id): id is string => typeof id === "string" && mongoose.isValidObjectId(id)) ||
            new Set(contactIds).size !== contactIds.length
        ) {
            res.status(400).json({ message: "1 dan 50 tagacha to‘g‘ri kontakt tanlang." });
            return;
        }

        const message = typeof req.body.message === "string" ? req.body.message.trim() : "";
        const file = req.file;
        if (typeof req.body.message !== "undefined" && typeof req.body.message !== "string") {
            res.status(400).json({ message: "Xabar matni noto‘g‘ri." });
            return;
        }
        if (message.length > (file ? 3000 : 4096)) {
            res.status(400).json({
                message: file
                    ? "Fayl bilan yuboriladigan SMS matni 3000 belgidan oshmasligi kerak."
                    : "Xabar 4096 belgidan oshmasligi kerak.",
            });
            return;
        }
        if (!message && !file) {
            res.status(400).json({ message: "Matn yozing yoki fayl tanlang." });
            return;
        }

        try {
            const contacts = await Contact.find({ _id: { $in: contactIds } }).lean();
            if (contacts.length !== contactIds.length) {
                res.status(404).json({ message: "Tanlangan kontaktlardan biri topilmadi." });
                return;
            }

            const contactById = new Map(contacts.map((contact) => [contact._id.toString(), contact]));
            const orderedContacts = contactIds.map((id) => contactById.get(id)!);

            if (!config.eskizEmail || !config.eskizPassword) {
                res.status(503).json({
                    message: "Eskiz sozlanmagan. ESKIZ_EMAIL va ESKIZ_PASSWORD qiymatlarini backend .env fayliga kiriting.",
                });
                return;
            }
            let publicApiBaseUrl: string | undefined;
            if (file) {
                if (!config.publicApiUrl) {
                    res.status(503).json({
                        message: "Fayl havolasi uchun PUBLIC_API_URL ni backend .env fayliga kiriting.",
                    });
                    return;
                }
                let publicApi: URL;
                try {
                    publicApi = new URL(config.publicApiUrl);
                } catch {
                    res.status(400).json({ message: "PUBLIC_API_URL noto‘g‘ri formatda." });
                    return;
                }
                if (
                    publicApi.protocol !== "https:" &&
                    publicApi.hostname !== "localhost" &&
                    publicApi.hostname !== "127.0.0.1"
                ) {
                    res.status(400).json({ message: "PUBLIC_API_URL HTTPS manzil bo‘lishi kerak." });
                    return;
                }
                publicApiBaseUrl = publicApi.origin;
            }

            const prepared = orderedContacts.map((contact) => ({
                contact,
                phone: normalizePhone(contact.phone).replace(/\D/g, ""),
            }));
            const sendable = prepared.filter(({ phone }) => /^998\d{9}$/.test(phone));
            const results: Array<{
                contactId: string;
                name: string;
                status: "accepted" | "failed";
                providerId?: string;
                error?: string;
            }> = [];
            for (const { contact, phone } of prepared) {
                if (!/^998\d{9}$/.test(phone)) {
                    results.push({
                        contactId: contact._id.toString(),
                        name: contact.name,
                        status: "failed",
                        error: "Eskiz O‘zbekiston raqamini 998XXXXXXXXX formatida kutadi.",
                    });
                }
            }

            const eskizToken = sendable.length > 0
                ? await getEskizToken(config.eskizEmail, config.eskizPassword)
                : undefined;

            let sharedFileId: mongoose.Types.ObjectId | undefined;
            let fileUrl: string | undefined;
            if (file && sendable.length > 0) {
                const token = randomBytes(32).toString("hex");
                const filename = file.originalname.replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 180) || "file";
                const sharedFile = await SmsFile.create({
                    token,
                    filename,
                    data: file.buffer,
                    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                });
                sharedFileId = sharedFile._id;
                fileUrl = `${publicApiBaseUrl}/api/shared-files/${token}`;
            }

            if (eskizToken) {
                const smsText = [message, fileUrl ? `Fayl (7 kun amal qiladi): ${fileUrl}` : ""]
                    .filter(Boolean)
                    .join("\n");

                for (const { contact, phone } of sendable) {
                    try {
                        const providerId = await sendEskizSms(eskizToken, phone, smsText, config.eskizFrom);
                        results.push({
                            contactId: contact._id.toString(),
                            name: contact.name,
                            status: "accepted",
                            ...(providerId ? { providerId } : {}),
                        });
                    } catch (sendError) {
                        results.push({
                            contactId: contact._id.toString(),
                            name: contact.name,
                            status: "failed",
                            error: sendError instanceof Error
                                ? sendError.message
                                : "Eskiz orqali SMS yuborilmadi.",
                        });
                    }
                    await new Promise((resolve) => setTimeout(resolve, 100));
                }
            }

            const accepted = results.filter(({ status }) => status === "accepted").length;
            if (sharedFileId && accepted === 0) {
                await SmsFile.deleteOne({ _id: sharedFileId });
            }
            res.json({
                accepted,
                failed: results.filter(({ status }) => status === "failed").length,
                results,
            });
        } catch (error) {
            next(error);
        }
    });

    app.post("/api/users", requireAdmin, async (req, res, next) => {
        if (!isRecord(req.body)) {
            res.status(400).json({ message: "Forma ma’lumotlari noto‘g‘ri." });
            return;
        }

        const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
        const rawPhone = typeof req.body.phone === "string" ? req.body.phone.trim() : "";
        const bio = typeof req.body.bio === "string" ? req.body.bio.trim() : "";
        const category = typeof req.body.category === "string" ? req.body.category.trim() : "";
        const phoneInput = rawPhone.replace(/[\s()-]/g, "");
        const telegramIdInput = req.body.telegramId;
        let telegramId: number | undefined;

        if (!name || name.length > 100) {
            res.status(400).json({ message: "Ismni kiriting (ko‘pi bilan 100 belgi)." });
            return;
        }
        if (!/^\+?\d{7,15}$/.test(phoneInput)) {
            res.status(400).json({ message: "Telefon raqamini to‘g‘ri formatda kiriting." });
            return;
        }
        if (typeof req.body.bio !== "undefined" && typeof req.body.bio !== "string") {
            res.status(400).json({ message: "BIO matn ko‘rinishida bo‘lishi kerak." });
            return;
        }
        if (bio.length > 1000) {
            res.status(400).json({ message: "BIO 1000 belgidan oshmasligi kerak." });
            return;
        }
        if (!category || category.length > 40) {
            res.status(400).json({ message: "Kategoriyani tanlang (ko‘pi bilan 40 belgi)." });
            return;
        }
        if (typeof telegramIdInput === "number") {
            if (!Number.isSafeInteger(telegramIdInput) || telegramIdInput < 1) {
                res.status(400).json({ message: "Telegram ID raqamli va to‘g‘ri bo‘lishi kerak." });
                return;
            }
            telegramId = telegramIdInput;
        } else if (telegramIdInput !== undefined && telegramIdInput !== null && telegramIdInput !== "") {
            res.status(400).json({ message: "Telegram ID raqamli va to‘g‘ri bo‘lishi kerak." });
            return;
        }

        try {
            const phone = normalizePhone(phoneInput);
            const photo = telegramId === undefined ? undefined : await getTelegramProfilePhoto(telegramId);
            const contact = await Contact.create({
                name,
                phone,
                bio,
                category,
                ...(telegramId === undefined ? {} : { telegramId }),
                ...(photo ? { photo } : {}),
            });
            res.status(201).json({
                id: contact._id.toString(),
                name: contact.name,
                phone: contact.phone,
                bio: contact.bio,
                category: contact.category,
                telegramId: contact.telegramId,
                photo: contact.photo,
            });
        } catch (error) {
            if (error instanceof TelegramUserUnavailableError) {
                res.status(422).json({ message: error.message });
                return;
            }
            if (isDuplicateKeyError(error)) {
                res.status(409).json({ message: "Bu telefon raqami avval qo‘shilgan." });
                return;
            }
            next(error);
        }
    });

    app.patch("/api/categories", requireAdmin, async (req, res, next) => {
        if (!isRecord(req.body)) {
            res.status(400).json({ message: "Forma ma’lumotlari noto‘g‘ri." });
            return;
        }

        const from = typeof req.body.from === "string" ? req.body.from.trim() : "";
        const to = typeof req.body.to === "string" ? req.body.to.trim() : "";
        if (!from || !to || from.length > 40 || to.length > 40) {
            res.status(400).json({ message: "Kategoriya nomi noto‘g‘ri." });
            return;
        }

        try {
            const result = await Contact.updateMany({ category: from }, { $set: { category: to } });
            res.json({ updatedCount: result.modifiedCount });
        } catch (error) {
            next(error);
        }
    });

    app.patch("/api/users/:id", requireAdmin, async (req, res, next) => {
        if (!mongoose.isValidObjectId(req.params.id)) {
            res.status(400).json({ message: "Kontakt ID noto‘g‘ri." });
            return;
        }
        if (!isRecord(req.body)) {
            res.status(400).json({ message: "Forma ma’lumotlari noto‘g‘ri." });
            return;
        }

        const updates: Record<string, unknown> = {};
        if ("name" in req.body) {
            const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
            if (!name || name.length > 100) {
                res.status(400).json({ message: "Ismni kiriting (ko‘pi bilan 100 belgi)." });
                return;
            }
            updates.name = name;
        }
        if ("phone" in req.body) {
            const rawPhone = typeof req.body.phone === "string" ? req.body.phone.trim() : "";
            const phoneInput = rawPhone.replace(/[\s()-]/g, "");
            if (!/^\+?\d{7,15}$/.test(phoneInput)) {
                res.status(400).json({ message: "Telefon raqamini to‘g‘ri formatda kiriting." });
                return;
            }
            updates.phone = normalizePhone(phoneInput);
        }
        if ("bio" in req.body) {
            if (typeof req.body.bio !== "string" || req.body.bio.length > 1000) {
                res.status(400).json({ message: "BIO matn bo‘lishi va 1000 belgidan oshmasligi kerak." });
                return;
            }
            updates.bio = req.body.bio.trim();
        }
        if ("category" in req.body) {
            const category = typeof req.body.category === "string" ? req.body.category.trim() : "";
            if (!category || category.length > 40) {
                res.status(400).json({ message: "Kategoriyani tanlang (ko‘pi bilan 40 belgi)." });
                return;
            }
            updates.category = category;
        }
        if (Object.keys(updates).length === 0) {
            res.status(400).json({ message: "O‘zgartiriladigan ma’lumot kiritilmadi." });
            return;
        }

        const session = await mongoose.startSession();
        let contactNotFound = false;
        try {
            await session.withTransaction(async () => {
                const existingContact = await Contact.findById(req.params.id).session(session).lean();
                if (!existingContact) {
                    contactNotFound = true;
                    return;
                }

                await Contact.findByIdAndUpdate(
                    req.params.id,
                    { $set: updates },
                    { new: true, runValidators: true, session },
                );

                const linkedUserUpdates: Record<string, string> = {};
                if (typeof updates.name === "string") linkedUserUpdates.name = updates.name;
                if (typeof updates.phone === "string") linkedUserUpdates.phone = updates.phone;
                if (Object.keys(linkedUserUpdates).length > 0) {
                    await User.updateMany(
                        { phone: { $in: phoneCandidates(existingContact.phone) } },
                        { $set: linkedUserUpdates },
                        { session },
                    );
                }
            });

            if (contactNotFound) {
                res.status(404).json({ message: "Kontakt topilmadi." });
                return;
            }
            const contact = await Contact.findById(req.params.id).lean();
            if (!contact) {
                res.status(404).json({ message: "Kontakt topilmadi." });
                return;
            }
            res.json({
                id: contact._id.toString(),
                name: contact.name,
                phone: contact.phone,
                bio: contact.bio,
                category: contact.category || "Umumiy",
                telegramId: contact.telegramId,
                photo: contact.photo,
            });
        } catch (error) {
            if (isDuplicateKeyError(error)) {
                res.status(409).json({ message: "Bu telefon raqami boshqa kontaktga tegishli." });
                return;
            }
            next(error);
        } finally {
            await session.endSession();
        }
    });

    app.delete("/api/users/:id", requireAdmin, async (req, res, next) => {
        if (!mongoose.isValidObjectId(req.params.id)) {
            res.status(400).json({ message: "Kontakt ID noto‘g‘ri." });
            return;
        }

        try {
            const contact = await Contact.findByIdAndDelete(req.params.id).lean();
            if (!contact) {
                res.status(404).json({ message: "Kontakt topilmadi." });
                return;
            }
            res.json({ message: "Kontakt o‘chirildi." });
        } catch (error) {
            next(error);
        }
    });

    app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
        if (res.headersSent) {
            next(error);
            return;
        }
        if (error instanceof SyntaxError) {
            res.status(400).json({ message: "So‘rov JSON formati noto‘g‘ri." });
            return;
        }
        if (error instanceof multer.MulterError) {
            const message = error.code === "LIMIT_FILE_SIZE"
                ? "Fayl hajmi 10 MB dan oshmasligi kerak."
                : "Faqat bitta fayl biriktirish mumkin.";
            res.status(400).json({ message });
            return;
        }
        console.error("❌ API xatosi:", error);
        res.status(500).json({ message: "Serverda xatolik yuz berdi." });
    });

    const port = Number(config.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("PORT qiymati 1 dan 65535 gacha bo‘lishi kerak");
    }
    const apiServer = app.listen(port, () => console.log(`✅ API http://localhost:${port} da ishga tushdi`));
    bot.launch(() => console.log("✅ Bot ishga tushdi"));

    process.once("SIGINT", () => {
        bot.stop("SIGINT");
        apiServer.close();
    });
    process.once("SIGTERM", () => {
        bot.stop("SIGTERM");
        apiServer.close();
    });
}

main().catch((error) => {
    console.error("❌ Server xatosi:", error instanceof Error ? error.message : error);
    process.exit(1);
});
