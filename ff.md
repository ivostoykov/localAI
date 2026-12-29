If you're looking for general usage directions - [read here](README.md)

# Important Troubleshooting

## Give Firefox access to the extension

These steps are for Firefox 127 and later on desktop. Firefox 127 started showing Manifest V3 host permissions during installation and lets you revoke or restore them in the add-on's **Permissions and data** tab ([Firefox 127 release notes for developers](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/127#changes_for_add-on_developers), [Mozilla Add-ons blog](https://blog.mozilla.org/addons/2024/05/14/manifest-v3-updates/)). The optional scripts permission needs Firefox 153 or later; see [Scripts](docs/scripts.md).

The quick way: open Options and press **Check settings**. If Firefox is missing website access, the result shows **Allow access**; press it and allow the request.

Or set it up by hand:

1. Click the extensions button (the puzzle piece on the right of the address bar).

   <img src="media/01_manage.png" width="480" alt="Extensions panel with Local AI Helper and Manage extensions" title="Extensions panel"/>

2. Find Local AI Helper, click the three horizontal dots on the right and choose **Manage**.

   <img src="media/02_manage.png" width="210" alt="Extension menu with Manage" title="Open Manage"/>

3. On the add-on page, select the **Permissions and data** tab.

   <img src="media/03_permissions.png" width="680" alt="Permissions and data tab" title="Permissions and data"/>

4. Switch on **Access your data for all websites** if it is off.

   <img src="media/04_data.png" width="680" alt="Access your data for all websites switched on" title="Website access"/>

Firefox may also show **Access local files on your computer**; this extension does not need it.

This host permission lets the extension read the active page when you open the panel and read pages opened by the web search and link tools. The extension asks before sending a search query or page content, and shows the exact provider or URL. You can choose **Allow once**, **Cancel** or **Always allow**; an unanswered request expires after two minutes. Existing link-only permission still requires approval for searches.

### Scripts (optional)

Scripts are off unless you turn them on. In **Options → Scripts**, tick **Enable scripts** and allow the permission request. Firefox 153 or later shows this optional permission as **Allow unverified third-party scripts to access your data** on the **Permissions and data** tab; you can also switch it on there. Without the permission and the tick, scripts are not run and the model receives no script tools.
