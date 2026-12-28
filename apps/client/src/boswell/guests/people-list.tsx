// BoswellOS page sharing (AGPL-3.0).
// "People with access": every live guest grant on the page.
import { ActionIcon, Menu, NativeSelect, Stack, Text } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { IconDots } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useTimeAgo } from "@/hooks/use-time-ago";
import {
  apiErrorMessage,
  pageGuestsApi,
  type GuestRole,
  type PageGuest,
} from "./share-api";
import { useRemoveGuest, useUpdateGuestRole } from "./share-queries";
import { copyText, roleLabelKey } from "./share-copy";
import classes from "./share.module.css";

const ROLES: GuestRole[] = ["view", "comment", "edit"];

function LastOpened({ at }: { at: string | null }) {
  const { t } = useTranslation();
  const ago = useTimeAgo(at ?? undefined);
  return <>{at ? t("Last opened {{when}}", { when: ago }) : t("Not opened yet")}</>;
}

interface PeopleListProps {
  pageId: string;
  guests: PageGuest[];
  canChange: boolean;
}

export function PeopleList({ pageId, guests, canChange }: PeopleListProps) {
  const { t } = useTranslation();
  if (guests.length === 0) return null;
  return (
    <section aria-labelledby="guest-people-title">
      <h3 id="guest-people-title" className={classes.sectionTitle}>
        {t("People with access")}
      </h3>
      <Stack gap={0} role="list">
        {guests.map((g) => (
          <PersonRow key={g.id} pageId={pageId} guest={g} canChange={canChange} />
        ))}
      </Stack>
    </section>
  );
}

function PersonRow({
  pageId,
  guest,
  canChange,
}: {
  pageId: string;
  guest: PageGuest;
  canChange: boolean;
}) {
  const { t } = useTranslation();
  const updateRole = useUpdateGuestRole(pageId);
  const removeGuest = useRemoveGuest(pageId);
  const [working, setWorking] = useState(false);
  const label = guest.name || guest.email;

  async function copyLink() {
    setWorking(true);
    try {
      const { link } = await pageGuestsApi.link(guest.id);
      notifications.show({
        message: (await copyText(link))
          ? t("Link copied")
          : t("Couldn't copy. Your browser blocked it."),
      });
    } catch (err) {
      notifications.show({
        color: "red",
        message: apiErrorMessage(err, t("That didn't work. Please try again.")),
      });
    } finally {
      setWorking(false);
    }
  }

  async function sendAgain() {
    setWorking(true);
    try {
      await pageGuestsApi.resend(guest.id);
      notifications.show({
        message: t("Invitation sent again to {{contact}}", { contact: guest.email }),
      });
    } catch (err) {
      notifications.show({
        color: "red",
        message: apiErrorMessage(err, t("That didn't work. Please try again.")),
      });
    } finally {
      setWorking(false);
    }
  }

  function newLink() {
    modals.openConfirmModal({
      title: t("Make a new link?"),
      centered: true,
      children: (
        <Text size="sm">
          {t(
            "The old link for {{contact}} will stop working, and they will be signed out. We'll copy the new link for you.",
            { contact: guest.email },
          )}
        </Text>
      ),
      labels: { confirm: t("Make a new link"), cancel: t("Cancel") },
      onConfirm: async () => {
        try {
          const { link } = await pageGuestsApi.newLink(guest.id);
          notifications.show({
            message: (await copyText(link))
              ? t("New link copied. The old one no longer works.")
              : t("New link made. The old one no longer works."),
          });
        } catch (err) {
          notifications.show({
            color: "red",
            message: apiErrorMessage(err, t("That didn't work. Please try again.")),
          });
        }
      },
    });
  }

  function remove() {
    removeGuest.mutate(guest.id, {
      onSuccess: () =>
        notifications.show({
          message: t("Removed {{contact}}", { contact: guest.email }),
        }),
      onError: (err) =>
        notifications.show({
          color: "red",
          message: apiErrorMessage(err, t("That didn't work. Please try again.")),
        }),
    });
  }

  return (
    <div className={classes.person} role="listitem">
      <div className={classes.personTop}>
        <div className={classes.personName}>
          <Text component="p" size="sm" fw={500} title={label}>
            {label}
          </Text>
          {guest.name && (
            <Text component="p" size="xs" c="dimmed" title={guest.email}>
              {guest.email}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            {t("Invited by {{name}}", { name: guest.invitedBy.name })}
            {" · "}
            <LastOpened at={guest.lastSeenAt} />
          </Text>
        </div>
        {canChange && (
          <Menu position="bottom-end" withinPortal={false} shadow="md">
            <Menu.Target>
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label={t("More for {{contact}}", { contact: label })}
                loading={working}
              >
                <IconDots size={18} />
              </ActionIcon>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item onClick={() => void copyLink()}>{t("Copy link")}</Menu.Item>
              <Menu.Item onClick={() => void sendAgain()}>{t("Send again")}</Menu.Item>
              <Menu.Item onClick={newLink}>{t("New link")}</Menu.Item>
              <Menu.Divider />
              <Menu.Item color="red" onClick={remove}>
                {t("Remove")}
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
      </div>
      <NativeSelect
        size="xs"
        aria-label={t("What {{contact}} can do", { contact: label })}
        value={guest.role}
        disabled={!canChange}
        onChange={(e) =>
          updateRole.mutate(
            { grantId: guest.id, role: e.currentTarget.value as GuestRole },
            {
              onError: (err) =>
                notifications.show({
                  color: "red",
                  message: apiErrorMessage(
                    err,
                    t("That didn't work. Please try again."),
                  ),
                }),
            },
          )
        }
        data={ROLES.map((r) => ({ value: r, label: t(roleLabelKey(r)) }))}
      />
    </div>
  );
}
