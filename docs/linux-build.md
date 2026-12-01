# Сборка переносимой версии для Linux x86-64

Исходная сборка запускается через `npm ci` и `./start.sh`. Чтобы добавить в дистрибутив Python, распознавание речи без загрузки модели и импорт по ссылке, запустите `scripts/stage-linux.py`. Он принимает подготовленные компоненты и создаёт папку `runtime` рядом с приложением. Исполняемые файлы и модели в Git хранить не требуется.

Для этой сборки использованы Electron 45.5.0, relocatable CPython 3.12.15 из python-build-standalone, пакетные зависимости из `requirements-optional.txt`, выпуск yt-dlp 2026.11.23 для Linux x86-64 и модель Systran/faster-whisper-base, ревизия `ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66`. После сборки `runtime/components.json` содержит фактические версии установленных wheel-пакетов и контрольные суммы. [Дистрибутив CPython](https://github.com/astral-sh/python-build-standalone/releases) · [Выпуск yt-dlp](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.11.23) · [Модель](https://huggingface.co/Systran/faster-whisper-base/tree/ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66)

```sh
npm ci
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r requirements-optional.txt

python3 scripts/stage-linux.py \
  --electron node_modules/electron/dist \
  --python /path/to/relocatable-cpython-3.12 \
  --site-packages .venv/lib/python3.12/site-packages \
  --model /path/to/faster-whisper-base-snapshot \
  --ytdlp /path/to/yt-dlp_linux \
  --ytdlp-sha256 249ddb058234276bc449b9cd9492aad9f133bda5923c61a9e39983ae114ef17d \
  --notices /path/to/release-notices \
  --output runtime
```

В `--notices` передайте лицензии выпуска yt-dlp, включая `THIRD_PARTY_LICENSES.txt` и GNU GPLv3, лицензию MIT исходной модели Whisper и карточку выбранной версии модели. Лицензии Electron, Chromium, Python и установленных wheel-пакетов копируются вместе с компонентами. [Условия распространения yt-dlp](https://github.com/yt-dlp/yt-dlp/blob/2026.11.23/README.md#license) · [Лицензия Whisper](https://github.com/openai/whisper/blob/main/LICENSE)

`./start.sh` автоматически выбирает `runtime/electron`, `runtime/python/bin/python3.12` и модель из `runtime/whisper-base`. Личная библиотека, токены и профиль окна хранятся отдельно от папки программы.

Проверка кодирования на Linux с графической сессией выполняется командой `runtime/electron tests/export.cjs`. Тест создаёт временную библиотеку, экспортирует сцену со сдвинутой аудиодорожкой, открывает сохранённый проект и декодирует MP4 для проверки кадров и положения звука. Для среды CI команду можно выполнить через `xvfb-run`.
