var aiUserCommands = [];
var userCmdItemBtns = { 'edit': null, 'execute': null, 'paste': null, 'delete': null };
var userScrolled = false;
var sidebarMessages = [];
var userPredefinedCmd = [
  { "commandName": "usage", "commandDescription": "Show cloud usage and token counts for the last reply" },
  { "commandName": "add", "commandDescription": "Create a new predefined prompt" },
  { "commandName": "edit(command_name)", "commandDescription": "Edit the command corresponding to name, provided in the brackets" },
  { "commandName": "error", "commandDescription": "Show all retained errors" },
  { "commandName": "lastError", "commandDescription": "Alias for /error" },
  { "commandName": "showMessages", "commandDescription": "Show recent messages (up to 50). Add a number to show fewer." },
  { "commandName": "dump", "commandDescription": "Write the last raw model response to the console" },
  { "commandName": "model", "commandDescription": "Show model info" },
  { "commandName": "lastMessage", "commandDescription": "Show the latest sidebar message" },
  { "commandName": "list", "commandDescription": "Show all defined commands" },
  { "commandName": "tools", "commandDescription": "Switch tools on (temporary)" },
  { "commandName": "notools", "commandDescription": "Switch tools off (temporary)" },
  { "commandName": "debug", "commandDescription": "Enable debug logging" },
  { "commandName": "nodebug", "commandDescription": "Disable debug logging" },
  { "commandName": "pagetext", "commandDescription": "Enable page content filtering (show text only)" },
  { "commandName": "rawpage", "commandDescription": "Disable page content filtering (show raw HTML)" },
  { "commandName": "close", "commandDescription": "Close the panel" },
  { "commandName": "pin", "commandDescription": "Pin the sidebar (outside clicks do not close it)" },
  { "commandName": "unpin", "commandDescription": "Unpin the sidebar (outside clicks close it)" },
  { "commandName": "new", "commandDescription": "Start a new session (the current session stays saved)" },
  { "commandName": "clear", "commandDescription": "Alias for /new" },
  { "commandName": "delete", "commandDescription": "Delete the current session and start a new one" },
  { "commandName": "del", "commandDescription": "Alias for /delete" },
  { "commandName": "script", "commandDescription": "Test a user script with /script name {json}" },
  { "commandName": "skills", "commandDescription": "Open the Skills panel (alias /skill)" },
  { "commandName": "skill", "commandDescription": "Alias for /skills" },
  { "commandName": "copy", "commandDescription": "Copy the active session as plain text" },
  { "commandName": "copy_md", "commandDescription": "Copy the active session as Markdown" },
  { "commandName": "export", "commandDescription": "Download the active session as plain text" },
  { "commandName": "exp", "commandDescription": "Alias for /export" },
  { "commandName": "export_md", "commandDescription": "Download the active session as Markdown" },
  { "commandName": "exp_md", "commandDescription": "Alias for /export_md" },
  { "commandName": "options", "commandDescription": "Open the Options page" },
  { "commandName": "option", "commandDescription": "Alias for /options" },
  { "commandName": "opt", "commandDescription": "Alias for /options" },
  { "commandName": "help", "commandDescription": "Show the help and stop" }
];

// System commands win when a custom command uses the same name (#142).
function isSystemCommandName(commandName) {
  const name = (commandName ?? '').toLowerCase();
  if (!name) { return false; }
  return userPredefinedCmd.some(cmd => cmd.commandName.toLowerCase() === name);
}

function getShadowedCommandSuffix(commandName) {
  return isSystemCommandName(commandName) ? ' (shadowed by system command)' : '';
}

function getRibbon() { return getShadowRoot()?.querySelector('div.lai-ribbon'); }
function getActiveModel() {
  const ribbon = getRibbon()
  return ribbon.querySelector('#laiModelName')?.textContent;
}

async function attachCroppedContextMenuImage(base64) {
  if (!base64) { throw new Error('Captured image data is empty.'); }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) { bytes[i] = binary.charCodeAt(i); }
  const file = new File([bytes], `image-${Date.now()}.png`, { type: 'image/png' });
  const isSidebarActive = getSideBar()?.classList.contains('active');
  if (!isSidebarActive) { await laiSwapSidebarWithButton(); }
  await handleImageFile(file);
}

function laiSetImg(el) {
  if (!checkExtensionState()) { return; }
  const name = el?.getAttribute('data-type')?.toLowerCase();
  if (name) {
    el.src = chrome.runtime.getURL(`img/${name}.svg`);
  }
}

function showMessage(messagesToShow, type, timeout) {
  if (!messagesToShow) { return; }
  if (!Array.isArray(messagesToShow)) { messagesToShow = [messagesToShow]; }
  if (messagesToShow.length < 1) { return; }
  const types = ['success', 'error', 'info', 'warning'];
  type = types.find(el => el === type) || 'info';
  for (const message of messagesToShow) {
    const text = String(message);
    sidebarMessages.push({ time: new Date(), type, text });
    if (sidebarMessages.length > 50) sidebarMessages.shift();
    if (type === 'error') console.error(text);
  }
  messagesToShow = [...new Set(messagesToShow)];
  const shadowRoot = getShadowRoot();
  if (!shadowRoot) { return; }
  const sideBar = getSideBar();
  if (!sideBar) {
    console.error(`>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - showMessage: sidebar element not found.`);
    return;
  }
  if (!sideBar.classList.contains('active')) {
    setTimeout(() => {
      laiSwapSidebarWithButton()
        .catch(error => {
          console.error(
            `>>> ${manifest?.name ?? ''} - [${getLineNumber()}] - Error opening sidebar for message: ${error.message}`,
            error
          );
        });
    }, 0);
  }
  let msg = shadowRoot.querySelector('#feedbackMessage');
  if (type === 'warning' || type === 'error') {
    shadowRoot.querySelector('#errorMsgBtn')?.classList.remove('invisible');
  }
  let oldTimerId = msg.getAttribute('data-timerId');
  if (oldTimerId) {
    clearTimeout(parseInt(oldTimerId, 10));
  }

  if(!timeout){  timeout = type === 'error' ? 7500 : 3000;  }

  for (let i = 0; i < messagesToShow.length; i++) {
    const msgText = document.createElement('p');
    msgText.textContent = messagesToShow[i];
    msg.appendChild(msgText);
  }

  msg.classList.remove('success', 'error', 'info', 'warning');
  msg.classList.add('feedback-message-active', type || 'info');
  const timerId = setTimeout(() => {
    msg.replaceChildren();
    msg.classList.remove('feedback-message-active');
  }, timeout);
  if (timerId) {
    msg.setAttribute('data-timerId', timerId);
  }
}
