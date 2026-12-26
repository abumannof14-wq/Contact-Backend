import { Markup, Telegraf } from "telegraf";
import { config } from "../config/config";
import Contact from "../model/Contact";
import User from "../model/Users";
import { normalizePhone, phoneCandidates } from "../utils/phone";

const token = config.tgToken
const webAppUrl = config.webApp

if (!token || !webAppUrl) {
    throw new Error(
        'TELEGRAM_TOKEN_BOT yoki WEB_APPLICATION .env faylida berilmagan'
    );
}

const bot = new Telegraf(token);

function isDuplicateKeyError(error: unknown): boolean {
    return typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === 11000;
}

bot.start(async (ctx) => {
    if (ctx.chat.type !== 'private') return;

    await ctx.setChatMenuButton({ type: 'commands' });

    return ctx.reply(
        'Kirish uchun telefon raqamingizni yuboring.',
        Markup.keyboard([
            [Markup.button.contactRequest('📱 Telefon raqamni yuborish')],
        ])
            .resize()
            .oneTime()
    );
})

bot.on('contact', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    await ctx.setChatMenuButton({ type: 'commands' });

    const contact = ctx.message.contact;

    if (contact.user_id !== ctx.from.id) {
        return ctx.reply('O‘zingizning telefon raqamingizni yuboring.');
    }

    const phone = normalizePhone(contact.phone_number);
    const admin = await User.findOne({
        telegramId: ctx.from.id,
        phone: { $in: phoneCandidates(phone) },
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

        return ctx.reply(
            `Telefon raqamingiz tasdiqlandi, ${admin.name}! Input yonidagi Open tugmasini bosing.`,
            Markup.removeKeyboard()
        );
    }

    const existingAccount = await User.findOne({ telegramId: ctx.from.id }).select("role").lean();
    if (existingAccount?.role === "admin") {
        return ctx.reply('Admin akkauntingizdagi telefon raqami mos kelmadi.', Markup.removeKeyboard());
    }

    const registeredContact = await Contact.findOne({
        phone: { $in: phoneCandidates(phone) },
    }).lean();
    if (!registeredContact) {
        return ctx.reply(
            'Bu telefon raqami bazaga qo‘shilmagan. Administrator bilan bog‘laning.',
            Markup.removeKeyboard()
        );
    }

    const phoneOwner = await User.findOne({
        phone: { $in: phoneCandidates(phone) },
    }).select("telegramId").lean();
    if (phoneOwner && phoneOwner.telegramId !== ctx.from.id) {
        return ctx.reply(
            'Bu telefon raqami boshqa Telegram hisobiga bog‘langan.',
            Markup.removeKeyboard()
        );
    }

    try {
        await User.updateOne(
            { telegramId: ctx.from.id },
            {
                $set: {
                    name: registeredContact.name,
                    phone,
                    role: "user",
                },
            },
            { upsert: true, runValidators: true }
        );
    } catch (error) {
        if (isDuplicateKeyError(error)) {
            return ctx.reply(
                'Bu telefon raqami boshqa Telegram hisobiga bog‘langan.',
                Markup.removeKeyboard()
            );
        }
        throw error;
    }

    await Contact.updateOne(
        { _id: registeredContact._id },
        { $set: { telegramId: ctx.from.id } },
    );

    await ctx.setChatMenuButton({
        type: 'web_app',
        text: 'Open',
        web_app: {
            url: webAppUrl,
        },
    });

    return ctx.reply(
        `Telefon raqamingiz tasdiqlandi, ${registeredContact.name}! User sifatida kirish uchun input yonidagi Open tugmasini bosing.`,
        Markup.removeKeyboard()
    );
})

export default bot;