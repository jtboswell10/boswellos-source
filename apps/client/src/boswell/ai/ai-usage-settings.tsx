// BoswellOS AI panel (AGPL-3.0). Settings > AI usage (admins only).
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Loader,
  NumberInput,
  Progress,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from "@mantine/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { notifications } from "@mantine/notifications";
import SettingsTitle from "@/components/settings/settings-title.tsx";
import { DocumentTitle } from "@/components/ui/document-title.tsx";
import useUserRole from "@/hooks/use-user-role.tsx";
import { CustomAvatar } from "@/components/ui/custom-avatar.tsx";
import {
  AiUsageReport,
  getAiUsageReport,
  setAiUserCap,
  updateAiSettings,
} from "./ai-api";

const usd = (n: number) => `$${n.toFixed(n > 0 && n < 0.1 ? 4 : 2)}`;

function resetLabel(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "America/Chicago",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function monthName(label: string) {
  const [y, m] = label.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

export default function AiUsageSettings() {
  const { isAdmin } = useUserRole();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["boswell-ai", "admin-usage"],
    queryFn: getAiUsageReport,
    enabled: isAdmin,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["boswell-ai"] });

  if (!isAdmin) {
    return (
      <>
        <SettingsTitle title="AI usage" />
        <Alert color="gray">Only workspace admins can see AI usage.</Alert>
      </>
    );
  }

  return (
    <>
      <DocumentTitle title="AI usage" />
      <SettingsTitle title="AI usage" />
      {isLoading && <Loader size="sm" />}
      {error && <Alert color="red">Could not load AI usage.</Alert>}
      {data && <UsageBody data={data} onChanged={refresh} />}
    </>
  );
}

function UsageBody({ data, onChanged }: { data: AiUsageReport; onChanged: () => void }) {
  const org = data.settings.orgMonthlyCapUsd;
  const pct = org > 0 ? Math.min(100, (data.thisMonth.totalUsd / org) * 100) : 100;
  return (
    <Stack gap="lg" data-testid="ai-usage-page">
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <Card withBorder padding="md" radius="md">
          <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
            {monthName(data.thisMonth.label)}
          </Text>
          <Text size="xl" fw={700} data-testid="ai-usage-total">
            {usd(data.thisMonth.totalUsd)}
          </Text>
          <Progress value={pct} mt={6} color={pct >= 100 ? "red" : pct > 80 ? "orange" : "violet"} />
          <Text size="xs" c="dimmed" mt={6}>
            of {usd(org)} family ceiling. Resets {resetLabel(data.thisMonth.resetsAt)} Central.
          </Text>
        </Card>
        <Card withBorder padding="md" radius="md">
          <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
            {monthName(data.lastMonth.label)}
          </Text>
          <Text size="xl" fw={700}>
            {usd(data.lastMonth.totalUsd)}
          </Text>
          <Text size="xs" c="dimmed" mt={6}>
            Last month's total
          </Text>
        </Card>
        <Card withBorder padding="md" radius="md">
          <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
            Model mix this month
          </Text>
          <Stack gap={2} mt={6}>
            {Object.entries(data.thisMonth.modelMix).length === 0 && (
              <Text size="sm" c="dimmed">
                No AI use yet
              </Text>
            )}
            {Object.entries(data.thisMonth.modelMix).map(([id, m]) => (
              <Group key={id} justify="space-between">
                <Text size="sm">{m.label}</Text>
                <Text size="sm" c="dimmed">
                  {m.calls} calls · {usd(m.costUsd)}
                </Text>
              </Group>
            ))}
          </Stack>
        </Card>
      </SimpleGrid>

      <Limits data={data} onChanged={onChanged} />

      <div>
        <Title order={2} size="h5" mb="xs">
          People
        </Title>
        <Table.ScrollContainer minWidth={640}>
          <Table verticalSpacing="sm" data-testid="ai-usage-table">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Person</Table.Th>
                <Table.Th>This month</Table.Th>
                <Table.Th>Last month</Table.Th>
                <Table.Th>Models</Table.Th>
                <Table.Th>Monthly cap</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.people.map((p) => (
                <PersonRow key={p.userId} p={p} onChanged={onChanged} />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </div>
    </Stack>
  );
}

function Limits({ data, onChanged }: { data: AiUsageReport; onChanged: () => void }) {
  const [org, setOrg] = useState<number | string>(data.settings.orgMonthlyCapUsd);
  const [def, setDef] = useState<number | string>(data.settings.defaultUserCapUsd);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setOrg(data.settings.orgMonthlyCapUsd);
    setDef(data.settings.defaultUserCapUsd);
  }, [data.settings.orgMonthlyCapUsd, data.settings.defaultUserCapUsd]);
  const dirty =
    Number(org) !== data.settings.orgMonthlyCapUsd || Number(def) !== data.settings.defaultUserCapUsd;
  const save = async () => {
    setSaving(true);
    try {
      await updateAiSettings({ orgMonthlyCapUsd: Number(org), defaultUserCapUsd: Number(def) });
      notifications.show({ message: "AI limits saved" });
      onChanged();
    } catch {
      notifications.show({ color: "red", message: "Could not save limits" });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card withBorder padding="md" radius="md">
      <Title order={2} size="h5" mb={4}>
        Limits
      </Title>
      <Text size="sm" c="dimmed" mb="sm">
        When the family ceiling is reached, AI stops for everyone until the 1st. Each person also
        has their own monthly cap.
      </Text>
      <Group align="flex-end" gap="md">
        <NumberInput
          label="Family monthly ceiling"
          prefix="$"
          min={0}
          decimalScale={2}
          value={org}
          onChange={(v) => setOrg(v as number | string)}
          w={200}
          data-testid="ai-org-cap"
        />
        <NumberInput
          label="Default cap per person"
          prefix="$"
          min={0}
          decimalScale={2}
          value={def}
          onChange={(v) => setDef(v as number | string)}
          w={200}
          data-testid="ai-default-cap"
        />
        <Button onClick={save} loading={saving} disabled={!dirty}>
          Save
        </Button>
      </Group>
    </Card>
  );
}

function PersonRow({
  p,
  onChanged,
}: {
  p: AiUsageReport["people"][number];
  onChanged: () => void;
}) {
  const [cap, setCap] = useState<number | string>(p.capUsd);
  const [saving, setSaving] = useState(false);
  useEffect(() => setCap(p.capUsd), [p.capUsd]);
  const pct = p.capUsd > 0 ? Math.min(100, (p.thisMonth.costUsd / p.capUsd) * 100) : 100;
  const save = async (value: number | null) => {
    setSaving(true);
    try {
      await setAiUserCap(p.userId, value);
      notifications.show({ message: `Cap updated for ${p.name}` });
      onChanged();
    } finally {
      setSaving(false);
    }
  };
  return (
    <Table.Tr data-testid="ai-usage-row" data-email={p.email}>
      <Table.Td>
        <Group gap="sm" wrap="nowrap">
          <CustomAvatar avatarUrl={p.avatarUrl} name={p.name} size={30} />
          <div>
            <Text size="sm" fw={500}>
              {p.name}
            </Text>
            <Text size="xs" c="dimmed">
              {p.email}
            </Text>
          </div>
        </Group>
      </Table.Td>
      <Table.Td>
        <Text size="sm" fw={500} data-testid="ai-usage-person-month">
          {usd(p.thisMonth.costUsd)}
        </Text>
        <Progress value={pct} size="xs" mt={4} w={90} color={pct >= 100 ? "red" : "violet"} />
        <Text size="xs" c="dimmed">
          {p.thisMonth.calls} calls
        </Text>
      </Table.Td>
      <Table.Td>
        <Text size="sm">{usd(p.lastMonth.costUsd)}</Text>
      </Table.Td>
      <Table.Td>
        <Group gap={4}>
          {Object.entries(p.thisMonth.byModel).map(([id, m]) => (
            <Badge key={id} variant="light" color={id.includes("sonnet") ? "grape" : "blue"} size="sm" tt="none">
              {id.includes("sonnet") ? "Sonnet" : id.includes("haiku") ? "Haiku" : id} {m.calls}
            </Badge>
          ))}
        </Group>
      </Table.Td>
      <Table.Td>
        <Group gap={6} wrap="nowrap">
          <NumberInput
            size="xs"
            prefix="$"
            min={0}
            decimalScale={4}
            value={cap}
            onChange={(v) => setCap(v as number | string)}
            w={100}
            aria-label={`Monthly cap for ${p.name}`}
          />
          <Button
            size="xs"
            variant="default"
            loading={saving}
            disabled={Number(cap) === p.capUsd}
            onClick={() => save(Number(cap))}
          >
            Save
          </Button>
          {p.capIsCustom && (
            <Button size="xs" variant="subtle" onClick={() => save(null)} title="Use the default cap">
              Reset
            </Button>
          )}
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}
