// BoswellOS layout (AGPL-3.0). Choose which spaces are in the menu, and in what order.
// Opens from `customizeOpenAtom`. Mounted once, in the app shell.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ActionIcon,
  Button,
  Group,
  Loader,
  Modal,
  NativeSelect,
  Text,
  VisuallyHidden,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import {
  draggable,
  dropTargetForElements,
} from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import {
  attachClosestEdge,
  extractClosestEdge,
} from "@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge";
import { IconArrowDown, IconArrowUp, IconGripVertical } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAtom } from "jotai";
import { useTranslation } from "react-i18next";
import { customizeOpenAtom } from "@/boswell/layout/layout-atoms";
import { useIsPhone, useMenuSpaces, useUpdateLayout } from "@/boswell/layout/use-layout";
import { SpaceAvatar } from "@/features/space/components/space-avatar";
import type { ISpace } from "@/features/space/types/space.types";
import { moveSpace, stepSpace, type GroupKey, type Groups } from "./customize-groups";
import classes from "./customize-modal.module.css";

const DRAG_TYPE = "boswell-menu-space";

export function CustomizeModal() {
  const { t } = useTranslation();
  const [opened, setOpened] = useAtom(customizeOpenAtom);
  const isPhone = useIsPhone();
  const close = () => setOpened(false);

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={t("Customize your spaces")}
      fullScreen={isPhone}
      closeButtonProps={{ "aria-label": t("Close") }}
    >
      <CustomizeLoader onClose={close} />
    </Modal>
  );
}

// The modal keeps nothing while closed, so each opening starts from the menu as it is.
function CustomizeLoader({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { main, more, hidden, all, isLoading, isError } = useMenuSpaces();

  if (isLoading) return <Loader size="sm" aria-label={t("Loading")} />;
  if (isError && all.length === 0) {
    return (
      <div role="alert">
        <Text size="sm">{t("Your spaces can't be shown right now.")}</Text>
        <Button
          mt="sm"
          variant="default"
          onClick={() => queryClient.invalidateQueries({ queryKey: ["spaces"] })}
        >
          {t("Try again")}
        </Button>
      </div>
    );
  }
  const ids = (list: ISpace[]) => list.map((s) => s.id);
  return (
    <CustomizeForm
      spaces={all}
      start={{ main: ids(main), more: ids(more), hidden: ids(hidden) }}
      onClose={onClose}
    />
  );
}

interface CustomizeFormProps {
  spaces: ISpace[];
  start: Groups;
  onClose: () => void;
}

function CustomizeForm({ spaces, start, onClose }: CustomizeFormProps) {
  const { t } = useTranslation();
  const update = useUpdateLayout();
  const [groups, setGroups] = useState(start);
  const [said, setSaid] = useState("");
  const form = useRef<HTMLDivElement>(null);
  // Moving a row can drop the focus; the person needs it on the same control.
  const refocus = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    form.current?.querySelector<HTMLElement>(`[data-control="${refocus.current}"]`)?.focus();
    refocus.current = undefined;
  }, [groups]);

  const labels: Record<GroupKey, string> = {
    main: t("In my menu"),
    more: t("More spaces"),
    hidden: t("Hidden"),
  };
  const nameOf = (id: string) => spaces.find((s) => s.id === id)?.name ?? "";

  const step = (id: string, by: -1 | 1) => {
    const next = stepSpace(groups, id, by);
    if (next === groups) return;
    refocus.current = `${by < 0 ? "up" : "down"}-${id}`;
    setGroups(next);
    setSaid(
      t("{{name}} is now number {{place}} in your menu", {
        name: nameOf(id),
        place: next.main.indexOf(id) + 1,
      }),
    );
  };
  const move = (id: string, to: GroupKey, beforeId: string | null = null) => {
    setGroups((prev) => moveSpace(prev, id, to, beforeId));
    setSaid(t("{{name}} moved to {{group}}", { name: nameOf(id), group: labels[to] }));
  };
  const save = () =>
    update.mutate(
      { pinned: groups.main, hidden: groups.hidden },
      {
        onSuccess: onClose,
        onError: () =>
          notifications.show({
            message: t("Your changes weren't saved. Please try again."),
            color: "red",
          }),
      },
    );

  const spacesIn = (key: GroupKey) =>
    key === "main"
      ? groups.main.map((id) => spaces.find((s) => s.id === id)).filter((s): s is ISpace => !!s)
      : // The menu lists these by name, so show them that way here too.
        spaces.filter((s) => groups[key].includes(s.id));

  return (
    <div ref={form}>
      <Text size="sm" c="dimmed" mb="md">
        {t("This changes only your own menu. You can still find every space under All spaces.")}
      </Text>
      {(["main", "more", "hidden"] as const).map((key) => (
        <GroupBox
          key={key}
          group={key}
          label={labels[key]}
          empty={spacesIn(key).length === 0}
          onDropLast={(id) => move(id, key)}
        >
          {spacesIn(key).map((space, index, list) => (
            <CustomizeRow
              key={space.id}
              space={space}
              group={key}
              labels={labels}
              isFirst={index === 0}
              isLast={index === list.length - 1}
              nextId={list[index + 1]?.id ?? null}
              onStep={step}
              onMove={(id, to, beforeId) => {
                if (id === space.id && to !== key) refocus.current = `group-${id}`;
                move(id, to, beforeId);
              }}
            />
          ))}
        </GroupBox>
      ))}
      <VisuallyHidden aria-live="polite">{said}</VisuallyHidden>
      <Group justify="flex-end" className={classes.footer}>
        <Button variant="default" onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button onClick={save} loading={update.isPending}>
          {t("Save")}
        </Button>
      </Group>
    </div>
  );
}

interface GroupBoxProps {
  group: GroupKey;
  label: string;
  empty: boolean;
  onDropLast: (id: string) => void;
  children: React.ReactNode;
}

function GroupBox({ group, label, empty, onDropLast, children }: GroupBoxProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const drop = useRef(onDropLast);
  drop.current = onDropLast;
  const [over, setOver] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    return dropTargetForElements({
      element,
      canDrop: ({ source }) => source.data.type === DRAG_TYPE,
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: ({ source, location, self }) => {
        setOver(false);
        // A row inside took it.
        if (location.current.dropTargets[0]?.element !== self.element) return;
        drop.current(source.data.id as string);
      },
    });
  }, []);

  return (
    <section
      ref={ref}
      className={classes.group}
      data-over={over || undefined}
      aria-label={label}
      data-group={group}
    >
      <h3 className={classes.groupTitle}>{label}</h3>
      <ul className={classes.list}>{children}</ul>
      {empty && (
        <Text size="sm" c="dimmed" py="xs">
          {t("Nothing here")}
        </Text>
      )}
    </section>
  );
}

interface CustomizeRowProps {
  space: ISpace;
  group: GroupKey;
  labels: Record<GroupKey, string>;
  isFirst: boolean;
  isLast: boolean;
  nextId: string | null;
  onStep: (id: string, by: -1 | 1) => void;
  onMove: (id: string, to: GroupKey, beforeId?: string | null) => void;
}

function CustomizeRow(props: CustomizeRowProps) {
  const { space, group, labels, isFirst, isLast, onStep, onMove } = props;
  const { t } = useTranslation();
  const row = useRef<HTMLLIElement>(null);
  const grip = useRef<HTMLSpanElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [edge, setEdge] = useState<"top" | "bottom" | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const element = row.current;
    const dragHandle = grip.current;
    if (!element || !dragHandle) return;
    return combine(
      draggable({
        element,
        dragHandle,
        getInitialData: () => ({ type: DRAG_TYPE, id: space.id }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element,
        // Only the menu has an order; elsewhere the group itself takes the drop.
        canDrop: ({ source }) => group === "main" && source.data.type === DRAG_TYPE,
        getData: ({ input, element: el }) =>
          attachClosestEdge({}, { input, element: el, allowedEdges: ["top", "bottom"] }),
        onDrag: ({ self, source }) =>
          setEdge(
            source.data.id === space.id
              ? null
              : (extractClosestEdge(self.data) as "top" | "bottom" | null),
          ),
        onDragLeave: () => setEdge(null),
        onDrop: ({ source, self }) => {
          setEdge(null);
          const { nextId, onMove: moveTo } = latest.current;
          const id = source.data.id as string;
          const below = extractClosestEdge(self.data) === "bottom";
          // Dropped where it already is.
          if (id === space.id || (below && nextId === id)) return;
          moveTo(id, "main", below ? nextId : space.id);
        },
      }),
    );
  }, [space.id, group]);

  return (
    <li ref={row} className={classes.row} data-edge={edge ?? undefined} data-dragging={dragging || undefined}>
      <span ref={grip} className={classes.grip} aria-hidden>
        <IconGripVertical size={16} />
      </span>
      <SpaceAvatar name={space.name} logo={space.logo} />
      <span className={classes.name}>{space.name}</span>
      {group === "main" && (
        <>
          <ActionIcon
            variant="subtle"
            color="gray"
            className={classes.step}
            data-control={`up-${space.id}`}
            aria-label={t("Move {{name}} up", { name: space.name })}
            aria-disabled={isFirst || undefined}
            onClick={() => onStep(space.id, -1)}
          >
            <IconArrowUp size={16} />
          </ActionIcon>
          <ActionIcon
            variant="subtle"
            color="gray"
            className={classes.step}
            data-control={`down-${space.id}`}
            aria-label={t("Move {{name}} down", { name: space.name })}
            aria-disabled={isLast || undefined}
            onClick={() => onStep(space.id, 1)}
          >
            <IconArrowDown size={16} />
          </ActionIcon>
        </>
      )}
      <NativeSelect
        className={classes.select}
        data-control={`group-${space.id}`}
        aria-label={t("Where to show {{name}}", { name: space.name })}
        value={group}
        data={(["main", "more", "hidden"] as const).map((key) => ({
          value: key,
          label: labels[key],
        }))}
        onChange={(event) => onMove(space.id, event.currentTarget.value as GroupKey)}
      />
    </li>
  );
}
