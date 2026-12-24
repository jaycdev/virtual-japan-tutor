import type { ItemList } from "@vjt/api-client";
import { useT, type EntryRef } from "@vjt/core";
import { Icon } from "../components/ui/icon";
import { T, TableText } from "../components/Text.tsx";
import { useSheetBottomInset } from "../components/ui/sheet.ts";
import * as DialogPrimitives from "@rn-primitives/dialog";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

/**
 * The "Change list" sheet (issue #14, #171): a bottom sheet that moves the item
 * just saved. It lists the Learner's other Item Lists — the Default List marked
 * — and offers inline list creation, with create-then-move: the move only
 * follows a successful create.
 *
 * Issue #45 review: it is an RN Primitives Dialog like the windows, not an RN
 * Modal, pinned to the bottom edge on the phone. ×, tap-outside and Android
 * Back all arrive at `onClose` through the Root.
 */
export function SaveToSheet({
  lists,
  defaultListId,
  busy,
  error,
  onMoveToList,
  onCreateAndMove,
  onClose,
}: {
  lists: ItemList[];
  defaultListId: string | null;
  busy: boolean;
  /** A table entry (+params), so the note follows the Interface Language. */
  error: EntryRef | null;
  onMoveToList: (listId: string) => void;
  onCreateAndMove: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const inset = useSheetBottomInset();
  const { t, tp } = useT();

  const create = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setName("");
    onCreateAndMove(trimmed);
  };

  return (
    <DialogPrimitives.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitives.Portal>
        <DialogPrimitives.Overlay style={styles.backdrop} className="bg-backdrop" />
        <DialogPrimitives.Content
          style={StyleSheet.flatten([styles.sheet, { paddingBottom: 18 + inset }])}
          className="bg-card border-t border-border"
        >
          {/* The Dialog leaves the soft keyboard to the platform (Android
              resize), but the manual checklist still wants the inline "New list
              name" TextInput clear of the keyboard, so the avoiding view keeps
              it lifted inside the sheet. It sits inside the Content: the
              primitives' enter/exit transition needs the Content to be the
              Portal's direct child. */}
          <KeyboardAvoidingView
            style={styles.avoider}
            // Stock RNR; iOS-only, dead while app.config.ts targets android only.
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <View style={styles.head}>
              {/* The primitives want their title/description as their own Text; a
                  furigana line is a row of columns, not a string. So the a11y
                  names sit hidden and the visible lines draw with readings. */}
              <DialogPrimitives.Title style={styles.srOnly}>{tp("mobile.readerChangeList")}</DialogPrimitives.Title>
              <TableText
                segments={t("mobile.readerChangeList")}
                className="text-title-sm text-foreground"
                style={styles.title}
                accessibilityRole="header"
              />
              <Pressable
                testID="sheet-close"
                accessibilityRole="button"
                accessibilityLabel={tp("common.close")}
                onPress={onClose}
                hitSlop={8}
                style={styles.close}
              >
                <Icon name="close" size="md" strokeWidth={2.5} className="text-muted-foreground" />
              </Pressable>
            </View>
            <DialogPrimitives.Description style={styles.srOnly}>
              {tp("mobile.readerChangeListDescription")}
            </DialogPrimitives.Description>
            <TableText
              segments={t("mobile.readerChangeListDescription")}
              className="text-caption text-muted-foreground"
              style={styles.subtitle}
            />
            {error ? (
              <T
                k={error.k}
                params={error.params}
                accessibilityRole="alert"
                className="text-small text-destructive"
                style={styles.error}
              />
            ) : null}
            <ScrollView style={styles.list}>
              {lists.map((list) => (
                <Pressable
                  key={list.id}
                  testID={`save-list-${list.id}`}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => onMoveToList(list.id)}
                  style={styles.listRow}
                  className="border-b border-border"
                >
                  <Text className="text-body text-foreground">
                    {list.name}
                  </Text>
                  {list.id === defaultListId ? <T k="itemList.defaultWord" className="text-caption text-muted-foreground" /> : null}
                </Pressable>
              ))}
            </ScrollView>
            <View style={styles.create}>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder={tp("reader.newListName")}
                className="text-body text-foreground placeholder:text-muted-foreground bg-background border border-border"
                style={styles.input}
              />
              <Pressable
                testID="create-list"
                accessibilityRole="button"
                accessibilityLabel={tp("mobile.readerCreateAndMoveAria")}
                disabled={busy || !name.trim()}
                onPress={create}
                style={styles.createButton}
                className="bg-primary"
              >
                <T k="reader.create" className="text-body text-primary-foreground" />
              </Pressable>
            </View>
          </KeyboardAvoidingView>
        </DialogPrimitives.Content>
      </DialogPrimitives.Portal>
    </DialogPrimitives.Root>
  );
}

// The Dialog portals are positioned entirely by these styles: an `absolute`
// inset inside the Shell's PortalHost, pinned to the bottom edge.
const positioned = { position: "absolute" as const };

const styles = StyleSheet.create({
  backdrop: { ...positioned, top: 0, left: 0, right: 0, bottom: 0 },
  // the sheet's own box: it grows with the keyboard padding the view adds
  avoider: { paddingBottom: 0 },
  sheet: {
    ...positioned,
    elevation: 12,
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    paddingTop: 8,
    paddingBottom: 18,
  },
  head: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingBottom: 8 },
  srOnly: { left: -9999, opacity: 0, position: "absolute" },
  title: { fontWeight: "600" },
  close: { marginLeft: "auto", width: 22, height: 22, alignItems: "center", justifyContent: "center" },
  subtitle: { marginBottom: 8, paddingHorizontal: 16 },
  error: { marginBottom: 8, paddingHorizontal: 16 },
  list: { maxHeight: 260 },
  listRow: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
  },
  create: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingTop: 12 },
  input: { flex: 1, minHeight: 44, borderRadius: 8, paddingHorizontal: 10 },
  createButton: {
    minHeight: 44,
    borderRadius: 8,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
});
