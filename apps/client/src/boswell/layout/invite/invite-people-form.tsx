// BoswellOS layout (AGPL-3.0).
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Collapse,
  Group,
  Input,
  Loader,
  Paper,
  Radio,
  Select,
  Stack,
  TagsInput,
  Text,
  Textarea,
} from "@mantine/core";
import { useId } from "@mantine/hooks";
import { IconChevronDown, IconChevronRight, IconPlus } from "@tabler/icons-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { MultiGroupSelect } from "@/features/group/components/multi-group-select.tsx";
import { useGetSpacesQuery } from "@/features/space/queries/space-query.ts";
import {
  useCreateInvitationMutation,
  useInvitePreviewQuery,
} from "@/features/workspace/queries/workspace-query.ts";
import { userRoleData } from "@/features/workspace/types/user-role-data.ts";
import { SpaceRole, UserRole } from "@/lib/types.ts";
import classes from "./invite.module.css";

const MESSAGE_MAX_LENGTH = 500;
// the server refuses more
const MAX_CHOICES = 25;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface Props {
  onClose: () => void;
  spaceId?: string;
}

export function InvitePeopleForm({ onClose, spaceId }: Props) {
  const { t } = useTranslation();
  const [emails, setEmails] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>(spaceId ? [spaceId] : []);
  const [spaceRole, setSpaceRole] = useState<string>(SpaceRole.WRITER);
  const [moreOpen, setMoreOpen] = useState(false);
  const [role, setRole] = useState<string>(UserRole.MEMBER);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [messageOpen, setMessageOpen] = useState(false);
  const [message, setMessage] = useState("");
  const messageId = useId();
  const moreId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const addMessageRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const invite = useCreateInvitationMutation();

  const spaces = useGetSpacesQuery({ limit: 100 });
  const shareable = (spaces.data?.items ?? []).filter(
    (space) => !space.isPersonal && space.membership?.role === SpaceRole.ADMIN,
  );
  // a space the person can't share is never sent, even if it was handed in
  const spaceIds = shareable.filter((s) => picked.includes(s.id)).map((s) => s.id);
  const tooManyGroups = groupIds.length > MAX_CHOICES;
  const preview = useInvitePreviewQuery(
    { groupIds, spaceIds },
    !spaces.isLoading && !tooManyGroups,
  );
  // the answer on screen must be for what is ticked now
  const answered = preview.isSuccess && !preview.isPlaceholderData && !preview.isFetching;

  useEffect(() => {
    if (!messageOpen && restoreFocusRef.current) {
      restoreFocusRef.current = false;
      addMessageRef.current?.focus();
    }
  }, [messageOpen]);

  function removeMessage() {
    restoreFocusRef.current = true;
    setMessage("");
    setMessageOpen(false);
  }

  async function send() {
    // tapping Send on an iPhone can leave the field focused, its last address not yet added
    const all = [...new Set([...emails, typed.trim()].filter(Boolean))];
    const wrong = all.filter((email) => !EMAIL.test(email));
    if (all.length === 0 || wrong.length > 0) {
      setEmailError(
        wrong.length > 0
          ? t("Check these email addresses: {{emails}}", { emails: wrong.join(", ") })
          : t("Add at least one email address."),
      );
      emailRef.current?.focus();
      return;
    }

    const trimmed = message.trim();
    try {
      await invite.mutateAsync({
        role,
        emails: all,
        groupIds,
        spaceIds,
        spaceRole: spaceRole as "reader" | "writer",
        ...(messageOpen && trimmed ? { message: trimmed } : {}),
      });
    } catch {
      return; // the mutation has said why; what they typed stays
    }
    onClose();
    if (pathname.endsWith("/settings/members")) navigate("?tab=invites");
  }

  function answer() {
    if (!preview.data) return "";
    const { spaces: seen, otherCount } = preview.data;
    const parts = seen.map((space) => space.name || t("Untitled"));
    if (otherCount === 1) parts.push(t("1 other space you can't open yourself"));
    if (otherCount > 1) {
      parts.push(t("{{number}} other spaces you can't open yourself", { number: otherCount }));
    }
    if (parts.length === 0) return t("Only their own private space.");
    return t("{{spaces}}, and their own private space.", { spaces: parts.join(", ") });
  }

  return (
    <Stack gap="lg" className={classes.form}>
      <TagsInput
        ref={emailRef}
        label={t("Email addresses")}
        description={t("For more than one, put a comma or a space between them.")}
        placeholder={emails.length === 0 ? "name@example.com" : undefined}
        splitChars={[",", " ", ";"]}
        maxTags={50}
        value={emails}
        searchValue={typed}
        onSearchChange={setTyped}
        onChange={(value) => {
          setEmails(value);
          setEmailError(null);
        }}
        error={emailError}
        inputMode="email"
        data-autofocus
        autoComplete="off"
        data-1p-ignore
        data-lpignore="true"
        data-bwignore
        data-form-type="other"
      />

      {spaces.isLoading ? (
        <Loader size="sm" aria-label={t("Loading...")} />
      ) : spaces.isError ? (
        <Alert color="red" variant="light" role="alert">
          <Text size="sm">{t("Your spaces didn't load.")}</Text>
          <Button variant="subtle" mt="xs" onClick={() => void spaces.refetch()}>
            {t("Try again")}
          </Button>
        </Alert>
      ) : (
        <Checkbox.Group
          label={t("Which spaces should they see?")}
          description={
            shareable.length > 0
              ? t("They can open every page in the spaces you tick.")
              : t("You don't manage any spaces you can share.")
          }
          value={spaceIds}
          onChange={setPicked}
          maxSelectedValues={MAX_CHOICES}
        >
          <Box mt="xs">
            {shareable.map((space) => (
              <div key={space.id} className={classes.choice}>
                <Checkbox value={space.id} label={space.name} />
              </div>
            ))}
          </Box>
        </Checkbox.Group>
      )}

      {spaceIds.length > 0 && (
        <Radio.Group
          label={t("What may they do there?")}
          value={spaceRole}
          onChange={(value) => setSpaceRole(String(value))}
        >
          <Box mt="xs">
            <div className={classes.choice}>
              <Radio value={SpaceRole.WRITER} label={t("Read, add and change pages")} />
            </div>
            <div className={classes.choice}>
              <Radio value={SpaceRole.READER} label={t("Only read")} />
            </div>
          </Box>
        </Radio.Group>
      )}

      <Box>
        <Button
          variant="subtle"
          color="gray"
          px="xs"
          mih={44}
          leftSection={moreOpen ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
          aria-expanded={moreOpen}
          aria-controls={moreId}
          onClick={() => setMoreOpen((open) => !open)}
        >
          {t("More choices")}
        </Button>
        {/* display-none keeps the group list's own state while it is closed */}
        <Collapse id={moreId} expanded={moreOpen} keepMountedMode="display-none">
          <Stack gap="md" pt="xs">
            <Select
              label={t("Select role")}
              description={t("Select role to assign to all invited members")}
              data={userRoleData
                .filter((item) => item.value !== UserRole.OWNER)
                .map((item) => ({ value: item.value, label: t(item.label) }))}
              value={role}
              allowDeselect={false}
              checkIconPosition="right"
              onChange={(value) => value && setRole(value)}
            />
            <MultiGroupSelect
              label={t("Add to groups")}
              description={t(
                "Invited members will be granted access to spaces the groups can access",
              )}
              onChange={setGroupIds}
            />
            {tooManyGroups && (
              <Text size="sm" c="red" role="alert">
                {t("Choose {{number}} groups or fewer.", { number: MAX_CHOICES })}
              </Text>
            )}
          </Stack>
        </Collapse>
      </Box>

      {messageOpen ? (
        <Box>
          <Group justify="space-between" wrap="nowrap">
            <Input.Label htmlFor={messageId}>
              {t("Message")}{" "}
              <Text span c="dimmed" fw={400} inherit>
                {t("(optional)")}
              </Text>
            </Input.Label>
            <Button
              variant="subtle"
              color="gray"
              mih={44}
              aria-label={t("Remove message")}
              onClick={removeMessage}
            >
              {t("Remove")}
            </Button>
          </Group>
          <Textarea
            id={messageId}
            description={t("Included in the invitation email. Links will be removed.")}
            autosize
            minRows={4}
            maxRows={8}
            maxLength={MESSAGE_MAX_LENGTH}
            value={message}
            onChange={(event) => setMessage(event.currentTarget.value)}
            autoFocus
          />
          <Text size="xs" c="dimmed" ta="right" mt={4}>
            {message.length} / {MESSAGE_MAX_LENGTH}
          </Text>
        </Box>
      ) : (
        <Button
          ref={addMessageRef}
          variant="subtle"
          px="xs"
          mih={44}
          style={{ alignSelf: "flex-start" }}
          leftSection={<IconPlus size={14} />}
          onClick={() => setMessageOpen(true)}
        >
          {t("Add a custom message")}
        </Button>
      )}

      <Paper withBorder p="md" className={classes.answer} aria-live="polite">
        <Text fw={600}>{t("They will see:")}</Text>
        {preview.isError ? (
          <>
            <Text>{t("We couldn't check what they will see, so nothing can be sent yet.")}</Text>
            <Button variant="subtle" mt="xs" onClick={() => void preview.refetch()}>
              {t("Try again")}
            </Button>
          </>
        ) : (
          <Text>{answered ? answer() : t("Checking...")}</Text>
        )}
      </Paper>

      <Button
        mih={44}
        onClick={() => void send()}
        loading={invite.isPending}
        disabled={!answered || tooManyGroups}
      >
        {t("Send invitation")}
      </Button>
    </Stack>
  );
}
