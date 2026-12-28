// BoswellOS page sharing (AGPL-3.0).
// The "Invite" field: an email address or a cell number, with suggestions from
// the person's Google contacts when those are connected.
import { useMemo, useState } from "react";
import {
  Anchor,
  Box,
  Button,
  Combobox,
  Group,
  NativeSelect,
  Stack,
  Text,
  TextInput,
  useCombobox,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";
import {
  apiErrorMessage,
  contactKind,
  type ContactsStatus,
  type GuestContact,
  type GuestRole,
} from "./share-api";
import { useAddGuest, useContactSuggestions } from "./share-queries";
import { copyText, roleLabelKey } from "./share-copy";
import classes from "./share.module.css";

export const CONNECT_CONTACTS_URL = "https://planner.example.com/settings/gmail";
const ROLES: GuestRole[] = ["view", "comment", "edit"];

interface InviteFormProps {
  pageId: string;
  contacts: ContactsStatus;
}

export function InviteForm({ pageId, contacts }: InviteFormProps) {
  const { t } = useTranslation();
  const add = useAddGuest(pageId);
  const [value, setValue] = useState("");
  const [pickedName, setPickedName] = useState<string | undefined>();
  const [role, setRole] = useState<GuestRole>("view");
  const [error, setError] = useState<string | null>(null);
  const [manualLink, setManualLink] = useState<string | null>(null);
  const [debounced] = useDebouncedValue(value, 250);
  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
  });

  const suggestionsOn = contacts === "ready";
  const suggestions = useContactSuggestions(
    debounced,
    suggestionsOn && !pickedName,
  );
  const options = useMemo(() => {
    const list = suggestions.data?.contacts ?? [];
    const out: { key: string; name: string; contact: string }[] = [];
    for (const c of list as GuestContact[]) {
      const contact = c.email ?? c.phone;
      if (contact) out.push({ key: `${c.name}|${contact}`, name: c.name, contact });
    }
    return out;
  }, [suggestions.data]);

  const busy = add.isPending;

  async function submit(sendEmail: boolean) {
    setError(null);
    setManualLink(null);
    const contact = value.trim();
    if (!contactKind(contact)) {
      setError(t("Enter an email address or a cell number."));
      return;
    }
    try {
      const result = await add.mutateAsync({
        contact,
        role,
        sendEmail,
        ...(pickedName ? { name: pickedName } : {}),
      });
      setValue("");
      setPickedName(undefined);
      if (sendEmail) {
        notifications.show({
          message: result.emailed
            ? t("Invitation sent to {{contact}}", { contact: result.guest.email })
            : t(
                "Added {{contact}}, but the email didn't go out. Use Copy link to send it yourself.",
                { contact: result.guest.email },
              ),
          color: result.emailed ? undefined : "yellow",
        });
      } else if (await copyText(result.link)) {
        notifications.show({
          message: t("Link copied. {{contact}} now has access.", {
            contact: result.guest.email,
          }),
        });
      } else {
        setManualLink(result.link);
      }
    } catch (err) {
      setError(apiErrorMessage(err, t("That didn't work. Please try again.")));
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit(true);
      }}
      aria-label={t("Invite someone")}
    >
      <Stack gap="xs">
        <Combobox
          store={combobox}
          withinPortal={false}
          onOptionSubmit={(key) => {
            const picked = options.find((o) => o.key === key);
            if (picked) {
              setValue(picked.contact);
              setPickedName(picked.name);
            }
            combobox.closeDropdown();
          }}
        >
          <Combobox.Target>
            <TextInput
              label={t("Invite")}
              placeholder={t("Email address or cell number")}
              value={value}
              autoComplete="off"
              inputMode="email"
              error={error}
              disabled={busy}
              onChange={(e) => {
                setValue(e.currentTarget.value);
                setPickedName(undefined);
                setError(null);
                if (suggestionsOn) combobox.openDropdown();
              }}
              onFocus={() => suggestionsOn && combobox.openDropdown()}
              onBlur={() => combobox.closeDropdown()}
            />
          </Combobox.Target>
          <Combobox.Dropdown hidden={!suggestionsOn || options.length === 0}>
            <Combobox.Options>
              {options.map((o) => (
                <Combobox.Option value={o.key} key={o.key}>
                  <Text size="sm" lineClamp={1}>
                    {o.name}
                  </Text>
                  <Text size="xs" c="dimmed" lineClamp={1}>
                    {o.contact}
                  </Text>
                </Combobox.Option>
              ))}
            </Combobox.Options>
          </Combobox.Dropdown>
        </Combobox>

        {contacts === "needs_permission" && (
          <Text size="xs" c="dimmed">
            <Anchor
              href={CONNECT_CONTACTS_URL}
              target="_blank"
              rel="noopener noreferrer"
              size="xs"
            >
              {t("Connect Google contacts")}
            </Anchor>{" "}
            {t("to get suggestions as you type.")}
          </Text>
        )}

        <NativeSelect
          label={t("What they can do")}
          value={role}
          onChange={(e) => setRole(e.currentTarget.value as GuestRole)}
          data={ROLES.map((r) => ({ value: r, label: t(roleLabelKey(r)) }))}
          disabled={busy}
        />

        <div className={classes.inviteRow}>
          <Button type="submit" loading={busy} disabled={!value.trim()}>
            {t("Send invitation")}
          </Button>
          <Button
            variant="default"
            disabled={busy || !value.trim()}
            onClick={() => void submit(false)}
          >
            {t("Copy link")}
          </Button>
        </div>

        {manualLink && (
          <Box className={classes.manualLink}>
            <TextInput
              label={t("Copy this link")}
              value={manualLink}
              readOnly
              onFocus={(e) => e.currentTarget.select()}
              autoFocus
            />
          </Box>
        )}
      </Stack>
    </form>
  );
}
