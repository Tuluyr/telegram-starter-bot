import json, os, random, logging
from telegram import Update
from telegram.ext import Application, CommandHandler, ContextTypes

logging.basicConfig(level=logging.INFO)
TOKEN = os.getenv("SANTA_TOKEN", "9296350940:AAFlP_LqGQU0Y8EbQSBMdZDwFlgIUa56cbM")
SECRET_CODE = "polpoltolfol112"  # придумайте свой код — им вы становитесь админом
DATA_FILE = "santa.json"


def load_state():
    if os.path.exists(DATA_FILE):
        with open(DATA_FILE, encoding="utf-8") as f:
            return json.load(f)
    return {"admin": 0, "users": {}, "fixed": {}, "pairs": {}}


state = load_state()


def save_state():
    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)


def is_admin(user_id):
    return state["admin"] == user_id


def register(user, name=None):
    info = state["users"].get(str(user.id), {})
    info["name"] = name or info.get("name") or user.full_name
    info["username"] = user.username or info.get("username") or ""
    state["users"][str(user.id)] = info
    save_state()


def find_user(label):
    label = label.lstrip("@").strip().lower()
    for uid, info in state["users"].items():
        if label in ((info.get("username") or "").lower(), (info.get("name") or "").lower()):
            return int(uid)
    return None


def display(uid):
    info = state["users"].get(str(uid), {})
    if info.get("username"):
        return f"@{info['username']}"
    return info.get("name", str(uid))


def make_random(santas, fixed):
    """Раскидывает остаток случайно. fixed — закреплённые пары (uid -> uid).
    Возвращает dict santa -> giftee или None, если не сходится.
    Рандом никогда не дарит сам себе — самоподарок возможен только вручную."""
    free_giftees = [u for u in santas if u not in fixed.values()]
    free_santas = [u for u in santas if u not in fixed]
    result = dict(fixed)

    def backtrack(i, taken):
        if i == len(free_santas):
            return True
        santa = free_santas[i]
        candidates = [g for g in free_giftees if g not in taken and g != santa]
        random.shuffle(candidates)
        for g in candidates:
            result[santa] = g
            taken.add(g)
            if backtrack(i + 1, taken):
                return True
            taken.remove(g)
        result.pop(santa, None)
        return False

    return result if backtrack(0, set()) else None


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    register(update.effective_user)
    await update.message.reply_text("🎅 Привет! Ты в списке участников. Жди сообщения, кому ты даришь.")


async def join(update: Update, context: ContextTypes.DEFAULT_TYPE):
    name = " ".join(context.args) if context.args else None
    register(update.effective_user, name)
    await update.message.reply_text("Ты в списке участников 👍")


async def become_admin(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if state["admin"] not in (0, update.effective_user.id):
        return  # админ уже есть — молча игнорируем
    if not context.args or context.args[0] != SECRET_CODE:
        return  # неверный код — тоже молча
    state["admin"] = update.effective_user.id
    save_state()
    try:
        await update.message.delete()  # удаляем сообщение с кодом из чата
    except Exception:
        pass
    await update.message.reply_text(
        f"Ты админ. Твой ID: {update.effective_user.id}\n\n"
        "• /players — кто нажал Start\n"
        "• /fix @кто_дарит @кому_дарит — закрепить пару\n"
        "  (самоподарок: /fix @человек @человек)\n"
        "• /unfix @кто — снять закрепление\n"
        "• /fixedlist — посмотреть закрепления\n"
        "• /draw — провести жеребьёвку\n"
        "• /pairs — посмотреть все пары\n"
        "• /send — разослать каждому его пару в личку\n"
        "• /reset — стереть пары и закрепления")


async def players(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not is_admin(update.effective_user.id):
        return
    if not state["users"]:
        await update.message.reply_text("Пока никто не нажал /start.")
        return
    lines = []
    for uid, info in state["users"].items():
        name = info.get("name", "?")
        username = f"@{info['username']}" if info.get("username") else "без юзернейма"
        mark = " 🔒" if str(uid) in state["fixed"] else ""
        lines.append(f"• {name} ({username}) — ID: {uid}{mark}")
    await update.message.reply_text(
        f"Нажали Start ({len(state['users'])} чел.):\n" + "\n".join(lines) +
        "\n\n🔒 — есть закрепление")


async def fix(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not is_admin(update.effective_user.id):
        return
    if len(context.args) != 2:
        await update.message.reply_text("Так: /fix @кто_дарит @кому_дарит")
        return
    santa, giftee = find_user(context.args[0]), find_user(context.args[1])
    if santa is None or giftee is None:
        await update.message.reply_text(
            "Не нашёл участника. Пусть напишет боту /start или используй имя из /join.")
        return
    for s, g in state["fixed"].items():
        if g == giftee and int(s) != santa:
            await update.message.reply_text(
                f"{display(giftee)} уже закреплён за {display(int(s))}. Сначала /unfix.")
            return
    state["fixed"][str(santa)] = giftee
    save_state()
    if santa == giftee:
        await update.message.reply_text(
            f"Закрепил: {display(santa)} дарит сам себе 🎁 "
            "(это только ручное закрепление, рандом так не делает)")
    else:
        await update.message.reply_text(f"Закрепил: {display(santa)} → {display(giftee)}")


async def unfix(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not is_admin(update.effective_user.id):
        return
    if not context.args:
        await update.message.reply_text("Так: /unfix @кто_дарит")
        return
    santa = find_user(context.args[0])
    if santa and str(santa) in state["fixed"]:
        del state["fixed"][str(santa)]
        save_state()
        await update.message.reply_text("Закрепление снято.")
    else:
        await update.message.reply_text("У этого участника нет закрепления.")


async def fixed_list(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not is_admin(update.effective_user.id):
        return
    if not state["fixed"]:
        await update.message.reply_text("Закреплений нет.")
        return
    await update.message.reply_text(
        "Закреплённые пары:\n" +
        "\n".join(f"{display(int(s))} → {display(g)}" for s, g in state["fixed"].items()))


async def draw(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not is_admin(update.effective_user.id):
        return
    santas = [int(u) for u in state["users"]]
    for s in list(state["fixed"]):
        if int(s) not in santas:
            state["fixed"].pop(s)
    if len(santas) < 2:
        await update.message.reply_text("Нужно минимум 2 участника.")
        return
    fixed = {int(s): int(g) for s, g in state["fixed"].items()}
    if len(set(fixed.values())) != len(fixed):
        await update.message.reply_text("Ошибка: один получатель в двух закреплениях.")
        return
    result = make_random(santas, fixed)
    if result is None:
        await update.message.reply_text(
            "Жеребьёвка не сходится с этими закреплениями. "
            "Убери часть через /unfix и попробуй снова.")
        return
    state["pairs"] = {str(s): g for s, g in result.items()}
    save_state()
    await update.message.reply_text(
        "Готово! Пары разыграны.\n/pairs — посмотреть, /send — разослать в личку.")


async def pairs(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not is_admin(update.effective_user.id):
        return
    if not state["pairs"]:
        await update.message.reply_text("Пар пока нет — сначала /draw.")
        return
    await update.message.reply_text(
        "Пары (это видишь только ты):\n" +
        "\n".join(f"{display(int(s))} → {display(g)}" for s, g in state["pairs"].items()))


async def send(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not is_admin(update.effective_user.id):
        return
    if not state["pairs"]:
        await update.message.reply_text("Сначала /draw.")
        return
    ok, failed = 0, []
    for santa, giftee in state["pairs"].items():
        if int(santa) == int(giftee):
            text = "🎅 Тайный Санта!\nВыбери себе подарок сам — ты в списке исключений 🎁\nНикому не говори! 🤫"
        else:
            text = f"🎅 Тайный Санта!\nТы даришь подарок: {display(int(giftee))}\nНикому не говори! 🤫"
        try:
            await context.bot.send_message(int(santa), text)
            ok += 1
        except Exception:
            failed.append(
                f"{display(int(santa))} → {display(int(giftee))} "
                "(не дошло — пусть нажмёт Start у бота)")
    report = f"Отправлено: {ok} из {len(state['pairs'])}."
    if failed:
        report += "\nНе удалось:\n" + "\n".join(failed)
    try:
        await context.bot.send_message(state["admin"], report)
    except Exception:
        await update.message.reply_text(report)


async def reset(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not is_admin(update.effective_user.id):
        return
    state["pairs"], state["fixed"] = {}, {}
    save_state()
    await update.message.reply_text("Пары и закрепления стёрты. Участники на месте.")


def main():
    app = Application.builder().token(TOKEN).build()
    for cmd, fn in [("start", start), ("join", join), ("admin", become_admin),
                    ("players", players), ("fix", fix), ("unfix", unfix),
                    ("fixedlist", fixed_list), ("draw", draw), ("pairs", pairs),
                    ("send", send), ("reset", reset)]:
        app.add_handler(CommandHandler(cmd, fn))
    app.run_polling()


if __name__ == "__main__":
    main()
