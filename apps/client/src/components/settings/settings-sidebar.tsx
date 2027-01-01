import React, { useEffect, useState } from "react";
import {
  ActionIcon,
  Group,
  NativeSelect,
  ScrollArea,
  Text,
  Tooltip,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import {
  IconUser,
  IconSettings,
  IconUsers,
  IconArrowLeft,
  IconUsersGroup,
  IconSpaces,
  IconBrush,
  IconCoin,
  IconLock,
  IconKey,
  IconWorld,
  IconSparkles,
  IconPlug,
  IconHistory,
  IconShieldCheck,
  IconSpeakerphone,
} from "@tabler/icons-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import classes from "./settings.module.css";
import { useTranslation } from "react-i18next";
import { isCloud } from "@/lib/config.ts";
import useUserRole from "@/hooks/use-user-role.tsx";
import { useAtom } from "jotai";
import { entitlementAtom } from "@/ee/entitlement/entitlement-atom";
import { workspaceAtom } from "@/features/user/atoms/current-user-atom.ts";
import { Feature } from "@/ee/features";
import { useUpgradeLabel } from "@/ee/hooks/use-upgrade-label";
import {
  prefetchApiKeyManagement,
  prefetchApiKeys,
  prefetchBilling,
  prefetchGroups,
  prefetchLicense,
  prefetchScimTokens,
  prefetchShares,
  prefetchSpaces,
  prefetchSsoProviders,
  prefetchWorkspaceMembers,
  prefetchAuditLogs,
  prefetchVerifiedPages,
} from "@/components/settings/settings-queries.tsx";
import AppVersion from "@/components/settings/app-version.tsx";
import { useSettingsNavigation } from "@/hooks/use-settings-navigation";
import { BOSWELL_HIDDEN_SETTINGS } from "@/boswell/hidden-settings";
import { useInstalledIntegrations } from "@/features/integration/queries/integration-query";

type DataItem = {
  label: string;
  icon: React.ElementType;
  path: string;
  feature?: string;
  role?: "admin" | "owner";
  env?: "cloud" | "selfhosted";
  requiresInstalledIntegration?: boolean;
};

type DataGroup = {
  heading: string;
  items: DataItem[];
};

const groupedData: DataGroup[] = [
  {
    heading: "Account",
    items: [
      { label: "Profile", icon: IconUser, path: "/settings/account/profile" },
      {
        label: "Preferences",
        icon: IconBrush,
        path: "/settings/account/preferences",
      },
      {
        label: "API keys",
        icon: IconKey,
        path: "/settings/account/api-keys",
        feature: Feature.API_KEYS,
      },
      {
        label: "Connections",
        icon: IconPlug,
        path: "/settings/account/connections",
        requiresInstalledIntegration: true,
      },
    ],
  },
  {
    heading: "Workspace",
    items: [
      { label: "General", icon: IconSettings, path: "/settings/workspace" },
      { label: "Members", icon: IconUsers, path: "/settings/members" },
      {
        label: "Billing",
        icon: IconCoin,
        path: "/settings/billing",
        role: "admin",
        env: "cloud",
      },
      {
        label: "Security & SSO",
        icon: IconLock,
        path: "/settings/security",
        feature: Feature.SECURITY_SETTINGS,
        role: "admin",
      },
      { label: "Groups", icon: IconUsersGroup, path: "/settings/groups" },
      {
        label: "Spaces",
        icon: IconSpaces,
        path: "/settings/spaces",
        role: "admin",
      },
      { label: "Public sharing", icon: IconWorld, path: "/settings/sharing" },
      // No feature gate: without a license the page lists read-only, with archive and delete
      {
        label: "Announcements",
        icon: IconSpeakerphone,
        path: "/settings/announcements",
        role: "admin",
      },
      {
        label: "Verified pages",
        icon: IconShieldCheck,
        path: "/settings/verifications",
        feature: Feature.PAGE_VERIFICATION,
      },
      {
        label: "API management",
        icon: IconKey,
        path: "/settings/api-keys",
        feature: Feature.API_KEYS,
        role: "admin",
      },
      {
        label: "AI settings",
        icon: IconSparkles,
        path: "/settings/ai",
        role: "admin",
      },
      // BoswellOS: our own AI usage and caps page
      {
        label: "AI usage",
        icon: IconSparkles,
        path: "/settings/family-ai",
        role: "admin",
      },
      {
        label: "Integrations",
        icon: IconPlug,
        path: "/settings/integrations",
        role: "admin",
      },
      {
        label: "Audit logs & SIEM",
        icon: IconHistory,
        path: "/settings/audit",
        feature: Feature.AUDIT_LOGS,
        role: "owner",
      },
    ],
  },
  {
    heading: "System",
    items: [
      {
        label: "License & Edition",
        icon: IconKey,
        path: "/settings/license",
      },
    ],
  },
];

export default function SettingsSidebar() {
  const { t } = useTranslation();
  const location = useLocation();
  const [active, setActive] = useState(location.pathname);
  const { goBack } = useSettingsNavigation();
  const { isAdmin, isOwner } = useUserRole();
  const [entitlements] = useAtom(entitlementAtom);
  const [workspace] = useAtom(workspaceAtom);
  const upgradeLabel = useUpgradeLabel();
  const navigate = useNavigate();
  // Two menus beside the page need room; on anything narrower this is one select
  const narrow = useMediaQuery("(max-width: 61.99em)", undefined, {
    getInitialValueInEffect: false,
  });

  useEffect(() => {
    setActive(location.pathname);
  }, [location.pathname]);

  const { data: installedIntegrations } = useInstalledIntegrations();

  const hasFeature = (f: string) =>
    entitlements?.features?.includes(f) ?? false;

  const canShowItem = (item: DataItem) => {
    if (item.env === "cloud" && !isCloud()) return false;
    if (item.env === "selfhosted" && isCloud()) return false;
    if (item.role === "admin" && !isAdmin) return false;
    if (item.role === "owner" && !isOwner) return false;
    if (item.requiresInstalledIntegration && !installedIntegrations?.length) {
      return false;
    }
    return true;
  };

  const isItemDisabled = (item: DataItem) => {
    if (!item.feature) return false;
    // a lapsed license must still reach the export switch to turn it off
    if (
      item.path === "/settings/security" &&
      workspace?.settings?.export?.disabled
    ) {
      return false;
    }
    return !hasFeature(item.feature);
  };

  const visibleGroups = groupedData
    .filter((group) => group.heading !== "System" || (isAdmin && !isCloud()))
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => !BOSWELL_HIDDEN_SETTINGS.has(item.path) && canShowItem(item),
      ),
    }))
    .filter((group) => group.items.length > 0);

  if (narrow) {
    const current = visibleGroups
      .flatMap((group) => group.items)
      .find((item) => active.startsWith(item.path));

    return (
      <NativeSelect
        size="md"
        label={t("Settings")}
        value={current?.path ?? ""}
        onChange={(event) => {
          if (event.currentTarget.value) navigate(event.currentTarget.value);
        }}
        data={[
          ...(current
            ? []
            : [{ value: "", label: t("Choose a setting"), disabled: true }]),
          ...visibleGroups.map((group) => ({
            group: t(group.heading),
            items: group.items.map((item) => ({
              value: item.path,
              label: t(item.label),
              disabled: isItemDisabled(item),
            })),
          })),
        ]}
      />
    );
  }

  const menuItems = visibleGroups.map((group) => {
    return (
      <div key={group.heading}>
        <Text c="dimmed" className={classes.linkHeader}>
          {t(group.heading)}
        </Text>
        {group.items.map((item) => {
          let prefetchHandler: any;
          switch (item.label) {
            case "Members":
              prefetchHandler = prefetchWorkspaceMembers;
              break;
            case "Spaces":
              prefetchHandler = prefetchSpaces;
              break;
            case "Groups":
              prefetchHandler = prefetchGroups;
              break;
            case "Billing":
              prefetchHandler = prefetchBilling;
              break;
            case "License & Edition":
              if (entitlements?.tier !== "free") {
                prefetchHandler = prefetchLicense;
              }
              break;
            case "Security & SSO":
              prefetchHandler = () => {
                prefetchSsoProviders();
                prefetchScimTokens();
              };
              break;
            case "Public sharing":
              prefetchHandler = prefetchShares;
              break;
            case "API keys":
              prefetchHandler = prefetchApiKeys;
              break;
            case "API management":
              prefetchHandler = prefetchApiKeyManagement;
              break;
            case "Audit logs & SIEM":
              prefetchHandler = prefetchAuditLogs;
              break;
            case "Verified pages":
              prefetchHandler = prefetchVerifiedPages;
              break;
            default:
              break;
          }

          const isDisabled = isItemDisabled(item);

          if (isDisabled) {
            return (
              <Tooltip
                key={item.label}
                label={upgradeLabel}
                position="right"
                withArrow
              >
                <span
                  className={classes.link}
                  data-disabled
                  role="link"
                  aria-disabled="true"
                  tabIndex={0}
                  style={{
                    opacity: 0.5,
                    cursor: "not-allowed",
                  }}
                >
                  <item.icon className={classes.linkIcon} stroke={2} />
                  <span>{t(item.label)}</span>
                </span>
              </Tooltip>
            );
          }

          return (
            <Link
              onMouseEnter={prefetchHandler}
              className={classes.link}
              data-active={active.startsWith(item.path) || undefined}
              key={item.label}
              to={item.path}
              aria-current={active.startsWith(item.path) ? "page" : undefined}
            >
              <item.icon className={classes.linkIcon} stroke={2} />
              <span>{t(item.label)}</span>
            </Link>
          );
        })}
      </div>
    );
  });

  return (
    <nav className={classes.navbar} aria-label={t("Settings navigation")}>
      <Group className={classes.title} justify="flex-start">
        <ActionIcon
          onClick={goBack}
          variant="transparent"
          c="gray"
          aria-label={t("Back")}
        >
          <IconArrowLeft stroke={2} />
        </ActionIcon>
        <Text fw={500}>{t("Settings")}</Text>
      </Group>

      <ScrollArea w="100%" scrollbarSize={5}>{menuItems}</ScrollArea>

      {!isCloud() && <AppVersion />}

      {isCloud() && (
        <div className={classes.text}>
          <Text
            size="sm"
            c="dimmed"
            component="a"
            href="mailto:help@docmost.com"
          >
            help@docmost.com
          </Text>
        </div>
      )}
    </nav>
  );
}
