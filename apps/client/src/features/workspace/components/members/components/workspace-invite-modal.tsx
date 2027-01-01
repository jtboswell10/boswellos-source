import { InvitePeopleModal } from "@/boswell/layout/invite/invite-people-modal";
import useUserRole from "@/hooks/use-user-role.tsx";
import { Button } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useTranslation } from "react-i18next";

export default function WorkspaceInviteModal() {
  const { t } = useTranslation();
  const [opened, { open, close }] = useDisclosure(false);
  const { isAdmin } = useUserRole();

  if (!isAdmin) return null;

  return (
    <>
      <Button onClick={open}>{t("Invite people")}</Button>
      <InvitePeopleModal opened={opened} onClose={close} />
    </>
  );
}
