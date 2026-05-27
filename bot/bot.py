import os
import logging
from telegram import Update, InlineKeyboardButton, InlineKeyboardMarkup, WebAppInfo
from telegram.ext import Application, CommandHandler, MessageHandler, filters, ContextTypes

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

BOT_TOKEN = os.getenv("BOT_TOKEN", "YOUR_BOT_TOKEN")
MINI_APP_URL = os.getenv("MINI_APP_URL", "https://your-frontend.vercel.app")


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    keyboard = [[
        InlineKeyboardButton(
            "🎛️ Відкрити BeatForge",
            web_app=WebAppInfo(url=MINI_APP_URL)
        )
    ]]
    reply_markup = InlineKeyboardMarkup(keyboard)
    await update.message.reply_text(
        "🎵 *BeatForge* — твоя особиста AI-студія\n\n"
        "Завантажуй відео → витягуй звуки → накладай ефекти → зводь трек\n\n"
        "Натисни кнопку нижче щоб відкрити студію:",
        parse_mode="Markdown",
        reply_markup=reply_markup
    )


async def help_cmd(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(
        "🎛️ *BeatForge — як користуватись:*\n\n"
        "1️⃣ Відкрий студію через кнопку /start\n"
        "2️⃣ На вкладці *Відео* завантаж до 20 відео/аудіо файлів\n"
        "3️⃣ Напиши промт: що витягнути і як обробити\n"
        "   Приклади:\n"
        "   • `reverb + pitch up`\n"
        "   • `autotune major`\n"
        "   • `bass boost + compress`\n"
        "   • `vinyl + slow down`\n"
        "4️⃣ Натисни *Розбити на стеми* — отримаєш вокал/барабани/бас окремо\n"
        "5️⃣ Додай потрібні стеми на *Мікшер*\n"
        "6️⃣ Перетягуй доріжки, виставляй гучність, накладай ефекти\n"
        "7️⃣ Натисни *Зберегти MP3* — файл скачається\n\n"
        "🎚️ *Доступні ефекти:*\n"
        "Reverb, Delay, Chorus, Flanger, Phaser, Distortion,\n"
        "Bitcrush, Vinyl, Pitch Shift, Autotune, Robot,\n"
        "Vocoder, EQ, Compressor, Lo/Hi-pass, Time Stretch,\n"
        "Tape Stop, Stutter, Reverse, Fade In/Out",
        parse_mode="Markdown"
    )


async def studio(update: Update, context: ContextTypes.DEFAULT_TYPE):
    keyboard = [[
        InlineKeyboardButton(
            "🎛️ Відкрити студію",
            web_app=WebAppInfo(url=MINI_APP_URL)
        )
    ]]
    await update.message.reply_text(
        "Відкрий студію:",
        reply_markup=InlineKeyboardMarkup(keyboard)
    )


def main():
    app = Application.builder().token(BOT_TOKEN).build()
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("help", help_cmd))
    app.add_handler(CommandHandler("studio", studio))
    logger.info("Bot started")
    app.run_polling()


if __name__ == "__main__":
    main()
