// BoswellOS layout (AGPL-3.0). Settings: the list of settings sits beside the page, next to the main menu.
import type { ReactNode } from "react";
import { Container } from "@mantine/core";
import SettingsSidebar from "@/components/settings/settings-sidebar.tsx";
import classes from "./shell.module.css";

export function SettingsLayout({ children, pending }: { children: ReactNode; pending: boolean }) {
  return (
    <div className={classes.settings}>
      <div className={classes.settingsNav}>{!pending && <SettingsSidebar />}</div>
      <div className={classes.settingsPage}>
        <Container size={900} pb={80}>
          {children}
        </Container>
      </div>
    </div>
  );
}
