#!/usr/bin/env node
/**
 * SkeekS AI executor.
 *
 *   node bin/skeeks-ai-executor.mjs serve [--config <file>]   run the service
 *   node bin/skeeks-ai-executor.mjs check [--config <file>]   check the settings without listening
 *   node bin/skeeks-ai-executor.mjs backup [--config <file>]  one restic snapshot of the working folders (backup.mjs)
 *   node bin/skeeks-ai-executor.mjs backup-check [--restore-test] [--config <file>]  check the backups
 *
 * The file: --config, else SKEEKS_AI_EXECUTOR_CONFIG (a path only), else /etc/skeeks-ai/executor.json.
 * Exit codes: 0 — ok; 1 — no engine available (check) or a runtime failure; 78 — settings incomplete.
 */
import {spawnSync} from "node:child_process";
import {existsSync} from "node:fs";
import {join} from "node:path";
import {ConfigError, configPath, loadConfig} from "../src/executor/config.mjs";
import {createLog} from "../src/executor/log.mjs";
import {loadEngines, serve} from "../src/executor/executor.mjs";
import {createSandbox} from "../src/executor/sandbox/index.mjs";
import {probeTools} from "../src/executor/sandbox/tools.mjs";
import {backupProbe, checkBackup, makeBackup} from "../src/executor/backup.mjs";
import {probeBrowser} from "../src/executor/browser-worker.mjs";
import {createImages} from "../src/executor/images.mjs";
import {human} from "../src/executor/workspace/storage.mjs";
import {codeRevision, PROGRAM_DIR} from "../src/executor/revision.mjs";

const command = process.argv[2];
const path = configPath(process.argv.slice(3));

function fail(error) {
  if (error instanceof ConfigError) {
    process.stderr.write(error.message + "\n");
    process.exit(78);
  }
  process.stderr.write("Исполнитель не запустился: " + (error?.message || error) + "\n");
  process.exit(1);
}

/**
 * Modules of src/executor/attachment.py and what each one reads. Used by the attachment_read tool and the step mode;
 * an engine in the folder mode reads the chat's files in .attachments of its draft by itself and needs none of them.
 */
const ATTACHMENT_MODULES = [["Pillow", "PIL", "изображения"], ["PyMuPDF", "pymupdf|fitz", "PDF"], ["openpyxl", "openpyxl", "таблицы XLSX"]];

function attachmentsProbe(python) {
  const script = "import importlib.util as u\nfor names in " + JSON.stringify(ATTACHMENT_MODULES.map(m => m[1])) + ":\n" +
    "    print('1' if any(u.find_spec(n) for n in names.split('|')) else '0')";
  const probe = spawnSync(python, ["-c", script], {encoding: "utf8", timeout: 15000, windowsHide: true});
  if (probe.error || probe.status !== 0) return "недоступен — не запускается " + python + " (attachments.python); текст, DOCX и прочие файлы вложений движку недоступны через attachment_read";
  const found = String(probe.stdout).trim().split(/\s+/);
  const missing = ATTACHMENT_MODULES.filter((_, index) => found[index] !== "1");
  if (!missing.length) return "готов (" + python + ")";
  return "частично — у " + python + " нет модуля " + missing.map(([name, , what]) => name + " (не читаются " + what + ")").join(", ") +
    "; текст и DOCX читаются, файлы этих форматов доступны для скачивания; движки в режиме папки читают вложения из .attachments сами (README, «Разбор вложений»)";
}

async function check() {
  const config = loadConfig(path);
  const out = line => process.stdout.write(line + "\n");
  out("Настройки: " + path + " — в порядке.");
  // The code in the program folder; the running service shows its own in /health/ready («code»).
  const code = codeRevision();
  out("Программа: " + PROGRAM_DIR + " — версия " + (code.version ?? "?") + (code.commit ? ", коммит " + code.short + (code.ref ? " (" + code.ref + ")" : "") : ", не из git: коммит не известен") + ".");
  if (config.services.length === 1) out("Адрес службы: " + config.listen.host + ":" + config.listen.port + "; сервис: " + config.service.url + "; ключ связи: прочитан.");
  else {
    // Several services (README «Несколько сервисов»): each with its CRM, its share of the runs and its folders; keys are never printed.
    out("Адрес службы: " + config.listen.host + ":" + config.listen.port + "; сервисов: " + config.services.length + ", у каждого свой ключ связи (прочитаны).");
    for (const s of config.services) {
      out("Сервис «" + s.id + "»: " + s.url + "; цели " + s.allowedTargets.join(", ") + "; поручений до " + s.maxConcurrent +
        (s.root ? "; папки " + s.root : ""));
    }
  }
  if (config.listen.allowFrom.length) out("Допущенные адреса: " + config.listen.allowFrom.join(", ") + " (и сама машина).");
  if (config.listen.tls) {
    const t = config.listen.tls, c = t.certificate;
    out("HTTPS: " + t.host + ":" + t.port + "; сертификат " + c.names.join(", ") + ", действует до " + c.validTo.slice(0, 10) + " (" +
      (c.daysLeft < 0 ? "ИСТЁК — CRM не сможет подключиться" : c.daysLeft < 14 ? "осталось " + c.daysLeft + " дн. — продление не сработало?" : "осталось " + c.daysLeft + " дн.") + ").");
  }
  out("Поручения: до " + config.runs.maxConcurrent + " одновременно, связь " + config.runs.heartbeatSeconds + " с / предел " + config.runs.contactTimeoutSeconds +
    " с, шагов до " + config.runs.maxSteps + ", шаг до " + config.runs.stepTimeoutSeconds + " с, остановка до " + config.runs.drainSeconds + " с.");
  const {loaded, problems} = await loadEngines(config);
  let available = 0;
  for (const id of Object.keys(config.engines)) {
    if (problems[id]) { out("Движок " + id + ": недоступен — " + problems[id]); continue; }
    const options = config.engines[id];
    if (options.mode === "folder") {
      const engine = [...loaded.values()].find(entry => entry.options === options)?.engine;
      const version = engine?.version();
      if (!version) { out("Движок " + id + " (в папке): недоступен — программа " + (options.bin || options.kind) + " не запускается"); continue; }
      // An adapter knows which versions of its program it speaks to (flags and output change between them).
      const unsupported = engine.versionProblem?.(version);
      if (unsupported) { out("Движок " + id + " (в папке): не готов — " + unsupported); continue; }
      const login = options.auth.type === "subscription" ? "вход по подписке из " + options.auth.dir + (engine.loginFiles.some(name => existsSync(join(options.auth.dir, ...name.split("/")))) ? "" : " — файла входа там нет")
        : options.auth.type === "remote" ? "личная подписка на шлюзе"
        : options.auth.type === "gateway" ? "ключ через шлюз, поставщик " + options.auth.provider : "без входа";
      out("Движок " + id + " (в папке): готов (" + version + "; " + login + ")" + (options.kind === "test" ? " — тестовый, не для рабочей установки" : ""));
      available++;
      continue;
    }
    const kind = options.kind ?? id;
    if (kind === "opencode") {
      const probe = spawnSync(options.bin || "opencode", ["--version"], {encoding: "utf8", timeout: 15000, windowsHide: true});
      if (probe.error || probe.status !== 0) { out("Движок opencode: недоступен — программа " + (options.bin || "opencode") + " не запускается"); continue; }
      out("Движок opencode: готов (" + String(probe.stdout).trim().slice(0, 40) + ")");
    } else if (kind === "codex" || kind === "claude") {
      if (!existsSync(options.ssh.identityFile)) { out("Движок " + id + ": недоступен — нет файла ключа SSH " + options.ssh.identityFile); continue; }
      out("Движок " + id + ": готов к запуску по SSH на " + options.ssh.host + " (соединение не проверялось)");
    } else {
      out("Движок " + id + ": готов" + (kind === "test" ? " (тестовый, не для рабочей установки)" : ""));
    }
    available++;
  }
  if (config.browser.enabled) {
    // Not «the module is found»: a trial launch of Chromium with its sandbox, like the trial launch of the environment.
    const browser = await probeBrowser({playwright: config.browser.playwright, channel: config.browser.channel});
    out("Браузер: " + (browser.ok ? "готов (Chromium " + browser.version + ", пробный запуск с песочницей прошёл)"
      : "не работает — " + browser.problem + "; служба запустится, browser_check будет отказывать с этой причиной"));
  } else out("Браузер: выключен");
  if (config.images) {
    const images = await createImages(config.images, {});
    const state = await images.check(), c = config.images;
    if (images.provider.remote) out("Картинки (image_generate): " + (state.ok ? "готово — рисует студийный сервер " + c.settings.url : "не работает — " + state.problem + "; служба запустится, image_generate будет отказывать с этой причиной") + "; до " + c.parallel + " сразу, очередь " + c.queue);
    else out("Картинки (image_generate): " + (state.ok ? "готово — " + images.provider.title + " " + state.version + ", вход из " + images.provider.auth.dir
      : "не работает — " + state.problem + "; служба запустится, image_generate будет отказывать с этой причиной") +
      "; " + (c.parallel > 1 ? "до " + c.parallel + " сразу" : "по одной") + ", срок " + c.timeoutSeconds + " с, память " + c.memoryMb + " МБ, очередь " + c.queue + (images.provider.network.allow.length ? "" : "; узлы поставщика не заданы (network.allow) — в закрытой среде генерация не дойдёт до него"));
  } else out("Картинки (image_generate): выключено — нет раздела images и движка Codex в режиме folder со входом по подписке");
  if (config.draw) out("Рисование для других серверов: " + config.draw.clients.map(c => c.id + " (до " + c.parallel + " сразу)").join(", ") + "; свой ключ у каждого, открывает только рисование");
  if (config.workspaces) {
    const git = spawnSync(config.workspaces.git, ["--version"], {encoding: "utf8", timeout: 15000, windowsHide: true});
    out("Рабочие папки: " + config.workspaces.root + "; " + (git.error || git.status !== 0 ? "недоступны — не запускается " + config.workspaces.git : String(git.stdout).trim()));
    const st = config.workspaces.storage;
    out("Хранение: проект до " + human(st.quota.projectBytes) + ", черновик — файлы проекта и ещё " + human(st.quota.draftBytes) + ", поручения не принимаются при занятости диска от " +
      st.quota.diskFullPercent + " %; снимки " + st.retention.screenshotDays + " дн., черновик в архив через " + (st.retention.archiveDraftDays || "никогда — ") +
      (st.retention.archiveDraftDays ? " дн. без работы" : "") + ", уборка " + (st.housekeeping.intervalMinutes ? "раз в " + st.housekeeping.intervalMinutes + " мин" : "выключена"));
  } else out("Рабочие папки: не настроены (раздел workspaces) — поручения идут без папки");
  if (config.backup) {
    const probe = await backupProbe(config.backup, config.workspaces.root);
    out("Резервные копии: " + (probe.restic ? probe.restic : "restic недоступен — " + (probe.problem || "нет программы")) + "; файл пароля " + (probe.passwordFile ? "на месте" : "не найден") +
      "; хранение " + config.backup.keep.hourly + " ежечасных, " + config.backup.keep.daily + " ежедневных, " + config.backup.keep.monthly + " ежемесячных");
  } else out("Резервные копии: не настроены (раздел backup)");
  out("Разбор вложений: " + attachmentsProbe(config.attachments.python));
  const sandbox = await createSandbox(config.sandbox).check();
  out("Среда запуска (" + config.sandbox.mode + "): " + (sandbox.problems.length ? "не работает — " + sandbox.problems.join("; ")
    : config.sandbox.mode === "none" ? "выключена — команды движков без изоляции, только для стенда и разработки" : "готова (" + Object.values(sandbox.details).join(", ") + ")"));
  for (const warning of config.sandbox.mode === "none" ? [] : sandbox.warnings) out("Среда запуска: " + warning);
  if (!sandbox.problems.length) {
    // What an engine finds in the environment: Python with numpy and Pillow, venv for packages of the draft, ImageMagick.
    const tools = await probeTools(await createSandbox(config.sandbox));
    out("Средства движков в среде: " + (tools.skipped ? tools.text : tools.ok ? "есть — " + tools.text : "не все — " + tools.text));
  }
  for (const s of config.services) {
    const name = config.services.length === 1 ? "Сервис" : "Сервис «" + s.id + "»";
    try {
      const response = await fetch(s.url + "/", {method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(5000)});
      out(name + ": отвечает (HTTP " + response.status + ")");
    } catch {
      out(name + ": не отвечает по " + s.url);
    }
  }
  out(available ? "Готов: движков " + available + " из " + Object.keys(config.engines).length + "." : "Нет ни одного доступного движка.");
  if (sandbox.problems.length) out("Служба не запустится: среда запуска не работает.");
  process.exit(available && !sandbox.problems.length ? 0 : 1);
}

try {
  if (command === "check") await check();
  else if (command === "backup" || command === "backup-check") {
    const config = loadConfig(path);
    if (!config.backup) throw new ConfigError(["backup — раздел настроек резервных копий не задан"]);
    const log = createLog(config.log.level);
    const report = command === "backup"
      ? await makeBackup({backup: config.backup, root: config.workspaces.root, log})
      : await checkBackup({backup: config.backup, root: config.workspaces.root, log, restoreTest: process.argv.includes("--restore-test"), git: config.workspaces.git});
    process.stdout.write((command === "backup" ? "Копия сделана: " : report.ok ? "Копия в порядке: " : "Копия НЕ в порядке: ") + JSON.stringify(report) + "\n");
    process.exit(report.ok ? 0 : 1);
  }
  else if (command === "serve") {
    const config = loadConfig(path);
    await serve({config, log: createLog(config.log.level)});
  } else {
    process.stderr.write("Использование: skeeks-ai-executor serve|check|backup|backup-check [--restore-test] [--config <файл>]\n");
    process.exit(64);
  }
} catch (error) {
  fail(error);
}
