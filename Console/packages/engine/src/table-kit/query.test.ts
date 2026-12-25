import { renderHook, act } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { deriveClientQuery, normalizeTableQueryState, useTableQueryState } from "./query";
import { matchesMultiSelectOption } from "./multiSelect";
import vectors from "./multiSelectCodecVectors.json";
import { decodeMultiSelectValue, encodeMultiSelectValue } from "@gemsforge/ui-tamagui";

interface Row {
  name: string;
  category: string;
}

const rows: Row[] = [
  { name: "Beta", category: "B" },
  { name: "Alpha", category: "A" },
  { name: "Gamma", category: "A" },
];

describe("Table Kit query contract", () => {
  it("normalizes unsafe pagination values and search whitespace", () => {
    expect(normalizeTableQueryState({ search: "  alpha ", pageIndex: -1, pageSize: 0 })).toEqual({
      search: "alpha",
      filters: {},
      sort: [],
      pageIndex: 0,
      pageSize: 1,
    });
  });

  it("composes search, filter, sort, and pagination against one result set", () => {
    const result = deriveClientQuery(
      {
        search: "a",
        filters: { category: "A" },
        sort: [{ columnId: "name", direction: "descending" }],
        pageIndex: 0,
        pageSize: 1,
      },
      {
        rows,
        searchText: (row) => row.name,
        filterValue: (row, columnId) => (columnId === "category" ? row.category : undefined),
        compare: (left, right, columnId) => (columnId === "name" ? left.name.localeCompare(right.name) : 0),
      },
    );

    expect(result.total).toBe(2);
    expect(result.rows).toEqual([{ name: "Gamma", category: "A" }]);
  });

  it("keeps the shared multi-select codec vectors aligned", () => {
    for (const vector of vectors) {
      expect(decodeMultiSelectValue(vector.input)).toEqual(vector.decoded);
      expect(encodeMultiSelectValue(vector.decoded)).toBe(vector.encoded);
    }
  });

  it("filters multi-select rows by a whole NFC-normalized tag", () => {
    const result = deriveClientQuery(
      { search: "", filters: { tags: "🏡 Home" }, sort: [], pageIndex: 0, pageSize: 25 },
      {
        rows: [{ tags: "🏡 Home;💳 Credit" }, { tags: "🏡 Homework" }],
        searchText: (row) => row.tags,
        filterValue: (row) => row.tags,
        filterMatch: (row, column, expected) => column !== "tags" || matchesMultiSelectOption(row.tags, expected),
      },
    );
    expect(result.rows).toEqual([{ tags: "🏡 Home;💳 Credit" }]);
    expect(matchesMultiSelectOption("Cafe\u0301", "Café")).toBe(true);
  });

  it("preserves exact-equality filter behavior when no matcher is supplied", () => {
    const result = deriveClientQuery(
      { search: "", filters: { category: "A" }, sort: [], pageIndex: 0, pageSize: 25 },
      { rows, searchText: (row) => row.name, filterValue: (row) => row.category },
    );
    expect(result.rows).toEqual(rows.filter((row) => row.category === "A"));
  });

  it("restores uncontrolled query state per view and reports controlled changes", () => {
    const onStateChange = vi.fn();
    const hook = renderHook(({ viewId }) => useTableQueryState({ viewId, onStateChange }), {
      initialProps: { viewId: "grid" },
    });

    act(() => hook.result.current.setState((current) => ({ ...current, search: "grid" })));
    act(() => hook.rerender({ viewId: "list" }));
    expect(hook.result.current.state.search).toBe("");
    act(() => hook.result.current.setState((current) => ({ ...current, search: "list" })));
    act(() => hook.rerender({ viewId: "grid" }));

    expect(hook.result.current.state.search).toBe("grid");
    expect(onStateChange).toHaveBeenCalledTimes(2);
  });

  it("restores a named view's initial configuration until that view is changed", () => {
    const hook = renderHook(
      ({ viewId }) =>
        useTableQueryState({
          viewId,
          views: [{ id: "grid", configuration: { pageSize: 10, search: "grid" } }],
        }),
      { initialProps: { viewId: "grid" } },
    );

    expect(hook.result.current.state).toMatchObject({ pageSize: 10, search: "grid" });
    act(() => hook.result.current.setState((current) => ({ ...current, search: "changed" })));
    act(() => hook.rerender({ viewId: "list" }));
    act(() => hook.rerender({ viewId: "grid" }));

    expect(hook.result.current.state.search).toBe("changed");
  });

  it("supports controlled state updates and reset", () => {
    const onStateChange = vi.fn();
    const hook = renderHook(() =>
      useTableQueryState({
        state: { ...defaultState(), search: "controlled" },
        onStateChange,
      }),
    );

    act(() => hook.result.current.setState((current) => ({ ...current, pageIndex: 2 })));
    expect(onStateChange).toHaveBeenCalledWith({ ...defaultState(), search: "controlled", pageIndex: 2 });

    act(() => hook.result.current.reset());
    expect(onStateChange).toHaveBeenLastCalledWith(defaultState());
  });
});

function defaultState() {
  return {
    search: "",
    filters: {},
    sort: [],
    pageIndex: 0,
    pageSize: 25,
  } as const;
}
