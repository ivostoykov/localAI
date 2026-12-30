# Install Ollama for Local AI Helper

Choose **Ollama on this computer (recommended)** to run a local model. Follow the steps below. To skip the installation and model download, [use Ollama Cloud directly](#use-ollama-cloud-directly).

## What you need

- **Windows:** Windows 10 version 22H2 or newer, Home or Pro. An NVIDIA card needs driver 551.61 or newer; AMD cards need a ROCm v7/HIP7 or Vulkan-capable driver. The installer needs at least 4 GB free, plus space for models. ([Ollama Windows](https://docs.ollama.com/windows))
- **macOS:** macOS Sonoma (version 14) or newer. Apple M-series chips use the CPU and GPU; Intel Macs use the CPU only. ([Ollama macOS](https://docs.ollama.com/macos))
- **Linux:** x86_64 or ARM64. NVIDIA and AMD GPUs are optional; the CPU works. ([Ollama Linux](https://docs.ollama.com/linux))
- **Memory:** the suggested model, Gemma 4 E2B, is about 4.6 GB to download. Ollama recommends 8 GB of available VRAM, or unified memory on a Mac. With less memory it can use system RAM, but replies may be slower. Larger context windows need more memory. ([Ollama Quickstart](https://docs.ollama.com/quickstart))

Models can take tens to hundreds of GB of disk space, so make sure you have enough room.

## Install Ollama

### Windows

1. Open [ollama.com/download](https://ollama.com/download) in your browser and download the Windows installer (`OllamaSetup.exe`).
2. Run the installer and follow its prompts. You do not need administrator rights; it installs in your home folder.
3. When it finishes, look for the Ollama icon in the notification area next to the clock. Ollama is now running in the background. If you do not see it, open **Start** and start Ollama from there.

The `ollama` command is now available in Command Prompt, PowerShell and Windows Terminal.

### macOS

1. Open [ollama.com/download](https://ollama.com/download) and download the macOS version.
2. Open the downloaded `Ollama.dmg`, then drag the Ollama app into your **Applications** folder.
3. Open **Applications → Ollama**. If macOS asks whether Ollama may create a link in `/usr/local/bin`, allow it.
4. Look for the Ollama icon in the menu bar at the top of the screen.

### Linux

1. Open a terminal: press `Ctrl` + `Alt` + `T` (or search for **Terminal** in your applications). You will type the commands below and press `Enter` after each one.
2. Install Ollama with:

   ```bash
   curl -fsSL https://ollama.com/install.sh | sh
   ```

   Wait until the command finishes and returns to the prompt without an error.
3. Check that Ollama is running:

   ```bash
   systemctl status ollama --no-pager
   ```

   You should see `active (running)` in the output. If it says it is stopped, start it with `sudo systemctl start ollama` and check again.

## Allow the extension

Ollama refuses requests from browser extensions by default. Without this step the model list may still load, but every prompt fails with an HTTP 403 Forbidden error.

The value below allows browser extensions from Chrome, Firefox and Safari to use your Ollama. Do **not** use `OLLAMA_ORIGINS=*`: that would let any website you visit use your Ollama.

Value to enter:

```text
chrome-extension://*,moz-extension://*,safari-web-extension://*
```

### Windows

1. Quit Ollama: click the Ollama icon in the notification area and choose **Quit Ollama**.
2. Open **Settings** (Windows 11) or **Control Panel** (Windows 10) and search for **environment variables**.
3. Choose **Edit environment variables for your account**.
4. Click **New** under the top list (your user variables). Enter:
   - Variable name: `OLLAMA_ORIGINS`
   - Variable value: `chrome-extension://*,moz-extension://*,safari-web-extension://*`
5. Click **OK**, then **OK** again to close the windows.
6. Start Ollama from the **Start** menu. Look for its icon in the notification area.

Ollama must be restarted to read the new value.

### macOS

1. Open **Terminal** from **Applications → Utilities → Terminal**.
2. Run this command and press `Enter`:

   ```bash
   launchctl setenv OLLAMA_ORIGINS 'chrome-extension://*,moz-extension://*,safari-web-extension://*'
   ```

3. Quit Ollama from its menu-bar icon, then open Ollama again from **Applications**.

Ollama must be restarted to read the new value. Ollama's documentation does not say whether this setting survives restarting the computer. If you restart your Mac and the 403 error returns, run the command again and restart Ollama.

### Linux

1. Open a terminal and edit the Ollama service override:

   ```bash
   sudo systemctl edit ollama
   ```

   Use this command rather than editing `/etc/systemd/system/ollama.service` directly.
2. Add these two lines in the editor:

   ```ini
   [Service]
   Environment="OLLAMA_ORIGINS=chrome-extension://*,moz-extension://*,safari-web-extension://*"
   ```

3. Save and close the editor using its usual save-and-exit keys.
4. Reload systemd and restart Ollama:

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl restart ollama
   systemctl status ollama --no-pager
   ```

   The last command should show `active (running)`.

If Ollama is not running as a service, start it in a terminal with this command and leave the terminal open:

```bash
OLLAMA_ORIGINS='chrome-extension://*,moz-extension://*,safari-web-extension://*' ollama serve
```

## Download a model

In a terminal (Windows: Command Prompt or PowerShell; macOS/Linux: Terminal), run:

```bash
ollama pull gemma4:e2b
```

You should see a download progress bar and then return to the prompt. This downloads Gemma 4 E2B, about 4.6 GB. Ollama recommends 8 GB of available VRAM or unified memory for it; with less memory it can use system RAM, but replies may be slower.

You can also choose and download a local model from the Ollama app's setup prompts when you first open it. The command above works on every system.

## Finish in the extension

1. Open Local AI Helper's **Options** page. On a first install it opens by itself; after an update, open it from the extension's menu.
2. Press **Check settings**. If it reports that website access is missing in Firefox, press **Allow access** and allow the request.
3. On the first check, expect a `Problem:` row saying no model is selected. The check also fills the empty **Model** list with the models in your local Ollama.
4. Choose `gemma4:e2b` from the **Model** list.
5. Press **Save**. You should see **Settings saved**. The start panel disappears after your first save or model choice. You can press **Check settings** again to confirm the problem is gone.
6. Open any web page and click the Local AI Helper icon in the browser toolbar to open the chat panel. If you do not see the icon, click the puzzle piece first. Tabs that were open before the installation may need reloading.

Result rows start with `OK:`, `Problem:` or `Info:`. If Check settings reports a problem, follow the next step shown in its result. Saving still works even when a check finds a problem.

## Use Ollama Cloud directly

Ollama receives your prompts and any page text included in them. You [pay for usage](https://ollama.com/pricing).

1. Open **Options → General**. Choose **Ollama Cloud** in the start panel. If you have already saved settings, enter `https://ollama.com/api/chat` in **Endpoint**.
2. [Create a separate Ollama API key](https://ollama.com/settings/keys) for this extension so you can revoke it independently.
3. Enter it in **Ollama Cloud API key**. Select **Reload models** beside **Model**, choose a model and select **Save**.
4. Select **Check settings** to confirm that Ollama accepts the saved key. The **Cloud** mark beside the model name in the sidebar tells you where it runs.

The extension stores the key unencrypted in this browser’s IndexedDB database `LocalAIKeys`. Settings can sync, but the key stays on this computer and is excluded from exports. Enter a key on each computer. Leave the field empty to keep a saved key. **Remove key** deletes the browser copy. Revoke the key in [Ollama settings](https://ollama.com/settings/keys) to stop it working elsewhere.

Chat works without an embedding endpoint. To search earlier messages by meaning, configure a separate **Embedding Endpoint** and embedding model.

## Use cloud models through a local Ollama

If your computer does not have enough memory for a local model, you can use Ollama's cloud models through your local Ollama:

1. Install Ollama and allow the extension as above.
2. In a terminal, run:

   ```bash
   ollama signin
   ```

   Follow the browser sign-in it opens.
3. In the extension's Options page, press the reload button beside the **Model** list (the circular arrow); **Check settings** does not load the cloud list. Choose a cloud model such as `gemma4:31b`, press **Save**, then press **Check settings**.

Ollama receives your prompts and page text. Check [Ollama pricing](https://ollama.com/pricing) for usage charges. With this setup the local Ollama handles sign-in.

## If something goes wrong

- **Ollama Cloud refused the key.** Create a replacement key, enter it in Options and select **Save**.
- **The local endpoint does not answer:** Make sure Ollama is running (look for its icon, or run `systemctl status ollama --no-pager` on Linux). In Options, press **Check settings** and check that **Endpoint** is `http://localhost:11434/api/chat`.
- **HTTP 403 Forbidden from local Ollama:** Ollama has refused the extension. Follow [Allow the extension](#allow-the-extension) for your system and restart Ollama. On macOS, if this happens after restarting the computer, repeat the `launchctl setenv` command.
- **No model in the list:** Download a model with `ollama pull gemma4:e2b`, press the model list's reload button in Options, then choose a model and press **Save**.
- **The model list loads but prompts fail:** This is usually the 403 error above. **Test connection** in Options reports the 403.
