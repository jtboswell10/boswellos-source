import { InvitePeopleForm } from "@/boswell/layout/invite/invite-people-form";

interface Props {
  onClose: () => void;
}

export function WorkspaceInviteForm({ onClose }: Props) {
  return <InvitePeopleForm onClose={onClose} />;
}
