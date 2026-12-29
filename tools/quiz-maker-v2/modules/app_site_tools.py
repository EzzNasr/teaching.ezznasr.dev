"""
The site tools on the Settings page: "Sync site assets" and "Resync lesson stylesheets".
"""

import os
from tkinter import messagebox

from modules import common, background, theme, site_assets


class AppSiteTools:
    """Site tools of the App window."""

    def _sync_assets(self):
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site root folder first.")
            return
        drive_cfg = common.get_drive_config(self.config_data)
        if not drive_cfg["web_app_url"]:
            if not messagebox.askyesno("Drive bridge not configured",
                                        "No Web App URL set — synced assets will have URL/File submission "
                                        "and attachment embeds disabled until you configure it.\n\nSync anyway?"):
                return
        # Sync overwrites assets/ from assets_templates/. If a live file was
        # edited directly (not in its template) that edit would be lost, so
        # say which files will really change and let the user stop first.
        # Both the comparison and the writing run in the background.
        web_app_url = drive_cfg["web_app_url"]
        background.run_in_background(
            self, lambda job: site_assets.preview_site_assets_changes(site_root, web_app_url),
            lambda changes: self._sync_assets_confirm(site_root, web_app_url, changes),
            lambda e: self._job_failed("Sync site assets", e),
            name="Comparing site assets", disable=[self.sync_btn, self.resync_btn])

    def _sync_assets_confirm(self, site_root, web_app_url, changes):
        replaced = [c for c in changes if c[1] == "changed"]
        if replaced:
            listing = "\n".join("  {}   (+{} / -{} lines)".format(n, a, r) for n, _s, a, r in replaced)
            if not messagebox.askyesno(
                    "Replace live files?",
                    "These files in assets/ differ from the versions in assets_templates/ and will be "
                    "REPLACED by the template versions:\n\n" + listing + "\n\n"
                    "If you edited any of them directly in assets/ instead of in assets_templates/, "
                    "that edit will be lost. (Run  python check_asset_drift.py  to see the differences.)\n\n"
                    "Continue?"):
                self.status_var.set("Sync cancelled.")
                return

        def synced(written):
            self.status_var.set("Synced: " + ", ".join(os.path.basename(p) for p in written))
            theme.notify(self, "Synced", "Updated:\n" + "\n".join(written))

        background.run_in_background(
            self, lambda job: site_assets.sync_site_assets(site_root, web_app_url), synced,
            lambda e: self._job_failed("Sync site assets", e),
            name="Syncing site assets", disable=[self.sync_btn, self.resync_btn])

    def _job_failed(self, title, e):
        text = str(e) or e.__class__.__name__
        self.status_var.set("{} failed: {}".format(title, text.splitlines()[0]))
        messagebox.showerror(title, "{} failed:\n\n{}".format(title, text))

    def _resync_lesson_stylesheets(self):
        site_root = self.site_root_var.get().strip()
        if not site_root or not os.path.isdir(site_root):
            messagebox.showerror("Site location missing", "Pick a valid site root folder first.")
            return

        def resynced(touched):
            self.status_var.set("Resynced base.css/forms.css into {} lesson folder(s).".format(len(touched)))
            theme.notify(self, "Resynced", "Updated base.css + forms.css in {} lesson folder(s).".format(len(touched)))

        background.run_in_background(
            self, lambda job: site_assets.sync_all_lesson_stylesheets(site_root), resynced,
            lambda e: self._job_failed("Resync lesson stylesheets", e),
            name="Resyncing lesson stylesheets", disable=[self.sync_btn, self.resync_btn])
