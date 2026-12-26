"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const telegraf_1 = require("telegraf");
const config_1 = require("../config/config");
const Contact_1 = __importDefault(require("../model/Contact"));
const Users_1 = __importDefault(require("../model/Users"));
const phone_1 = require("../utils/phone");
const token = config_1.config.tgToken;
const webAppUrl = config_1.config.webApp;
if (!token || !webAppUrl) {
    throw new Error('TELEGRAM_TOKEN_BOT yoki WEB_APPLICATION .env faylida berilmagan');
}
const bot = new telegraf_1.Telegraf(token);
function isDuplicateKeyError(error) {
    return typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === 11000;
}
bot.start(async (ctx) => {
    if (ctx.chat.type !== 'private')
        return;
    await ctx.setChatMenuButton({ type: 'commands' });
    return ctx.reply('Kirish uchun telefon raqamingizni yuboring.', telegraf_1.Markup.keyboard([
        [telegraf_1.Markup.button.contactRequest('📱 Telefon raqamni yuborish')],
    ])
        .resize()
        .oneTime());
});
bot.on('contact', async (ctx) => {
    if (ctx.chat.type !== 'private')
        return;
    await ctx.setChatMenuButton({ type: 'commands' });
    const contact = ctx.message.contact;
    if (contact.user_id !== ctx.from.id) {
        return ctx.reply('O‘zingizning telefon raqamingizni yuboring.');
    }
    const phone = (0, phone_1.normalizePhone)(contact.phone_number);
    const admin = await Users_1.default.findOne({
        telegramId: ctx.from.id,
        phone: { $in: (0, phone_1.phoneCandidates)(phone) },
        role: 'admin',
    });
    if (admin) {
        await ctx.setChatMenuButton({
            type: 'web_app',
            text: 'Open',
            web_app: {
                url: webAppUrl,
            },
        });
        return ctx.reply(`Telefon raqamingiz tasdiqlandi, ${admin.name}! Input yonidagi Open tugmasini bosing.`, telegraf_1.Markup.removeKeyboard());
    }
    const existingAccount = await Users_1.default.findOne({ telegramId: ctx.from.id }).select("role").lean();
    if (existingAccount?.role === "admin") {
        return ctx.reply('Admin akkauntingizdagi telefon raqami mos kelmadi.', telegraf_1.Markup.removeKeyboard());
    }
    const registeredContact = await Contact_1.default.findOne({
        phone: { $in: (0, phone_1.phoneCandidates)(phone) },
    }).lean();
    if (!registeredContact) {
        return ctx.reply('Bu telefon raqami bazaga qo‘shilmagan. Administrator bilan bog‘laning.', telegraf_1.Markup.removeKeyboard());
    }
    const phoneOwner = await Users_1.default.findOne({
        phone: { $in: (0, phone_1.phoneCandidates)(phone) },
    }).select("telegramId").lean();
    if (phoneOwner && phoneOwner.telegramId !== ctx.from.id) {
        return ctx.reply('Bu telefon raqami boshqa Telegram hisobiga bog‘langan.', telegraf_1.Markup.removeKeyboard());
    }
    try {
        await Users_1.default.updateOne({ telegramId: ctx.from.id }, {
            $set: {
                name: registeredContact.name,
                phone,
                role: "user",
            },
        }, { upsert: true, runValidators: true });
    }
    catch (error) {
        if (isDuplicateKeyError(error)) {
            return ctx.reply('Bu telefon raqami boshqa Telegram hisobiga bog‘langan.', telegraf_1.Markup.removeKeyboard());
        }
        throw error;
    }
    await Contact_1.default.updateOne({ _id: registeredContact._id }, { $set: { telegramId: ctx.from.id } });
    await ctx.setChatMenuButton({
        type: 'web_app',
        text: 'Open',
        web_app: {
            url: webAppUrl,
        },
    });
    return ctx.reply(`Telefon raqamingiz tasdiqlandi, ${registeredContact.name}! User sifatida kirish uchun input yonidagi Open tugmasini bosing.`, telegraf_1.Markup.removeKeyboard());
});
exports.default = bot;
