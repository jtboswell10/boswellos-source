// BoswellOS layout (AGPL-3.0).
import { Modal } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { useIsPhone } from "@/boswell/layout/use-layout";
import useUserRole from "@/hooks/use-user-role.tsx";
import { InvitePeopleForm } from "./invite-people-form";

export interface InvitePeopleModalProps {
  opened: boolean;
  onClose: () => void;
  /** Ticked already when the form opens. */
  spaceId?: string;
}

export function InvitePeopleModal({ opened, onClose, spaceId }: InvitePeopleModalProps) {
  const { t } = useTranslation();
  const isPhone = useIsPhone();
  const { isAdmin } = useUserRole();

  return (
    <Modal
      opened={opened && isAdmin}
      onClose={onClose}
      title={t("Invite people")}
      size={550}
      fullScreen={isPhone}
      centered
      closeButtonProps={{ "aria-label": t("Close"), size: isPhone ? 44 : undefined }}
    >
      <InvitePeopleForm onClose={onClose} spaceId={spaceId} />
    </Modal>
  );
}
