// BoswellOS page sharing (AGPL-3.0).
// The Share control in the page header: people outside the workspace on top,
// the existing public "Share to web" controls below.
import { useState } from "react";
import { Alert, Button, Divider, Indicator, Popover, Stack, Text } from "@mantine/core";
import { IconUsersPlus } from "@tabler/icons-react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { usePageQuery } from "@/features/page/queries/page-query";
import { useShareForPageQuery } from "@/features/share/queries/share-query";
import { PublicShareBody } from "@/features/share/components/share-modal";
import { extractPageSlugId } from "@/lib";
import { InviteForm } from "./invite-form";
import { PeopleList } from "./people-list";
import { useGuestList } from "./share-queries";
import classes from "./share.module.css";

interface ShareWindowProps {
  readOnly?: boolean;
}

export function ShareWindow({ readOnly }: ShareWindowProps) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const { pageSlug } = useParams();
  const { data: page } = usePageQuery({ pageId: extractPageSlugId(pageSlug) });
  const { data: share } = useShareForPageQuery(page?.id as string);
  const hasAccessList = !readOnly;

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-end"
      withArrow
      shadow="md"
      trapFocus
      returnFocus
    >
      <Popover.Target>
        <Button
          size="compact-sm"
          color="dark"
          variant="subtle"
          aria-haspopup="dialog"
          aria-expanded={opened}
          onClick={() => setOpened((o) => !o)}
          leftSection={
            <Indicator color="green" offset={5} disabled={!share} withBorder>
              <IconUsersPlus size={20} stroke={1.5} />
            </Indicator>
          }
        >
          {t("Share")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown
        className={classes.dropdown}
        role="dialog"
        aria-label={t("Share this page")}
      >
        <Stack gap="md">
          {hasAccessList && page?.id && (
            <GuestSection pageId={page.id} />
          )}
          {hasAccessList && <Divider />}
          <section aria-labelledby="share-public-title">
            <h3 id="share-public-title" className={classes.sectionTitle}>
              {t("Anyone with the link")}
            </h3>
            <PublicShareBody readOnly={!!readOnly} />
          </section>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

function GuestSection({ pageId }: { pageId: string }) {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useGuestList(pageId);

  if (isLoading) {
    return (
      <Text size="sm" c="dimmed" role="status">
        {t("Loading")}
      </Text>
    );
  }
  if (isError || !data) {
    return (
      <Alert color="red" variant="light" role="alert">
        {t("Couldn't load who has access. Close this and try again.")}
      </Alert>
    );
  }

  return (
    <Stack gap="md">
      {data.canShare ? (
        <InviteForm pageId={pageId} contacts={data.contacts} />
      ) : (
        <Alert color="gray" variant="light" role="note">
          {data.reason || t("This page can't be shared with people outside your workspace.")}
        </Alert>
      )}
      <PeopleList pageId={pageId} guests={data.guests} canChange />
    </Stack>
  );
}
