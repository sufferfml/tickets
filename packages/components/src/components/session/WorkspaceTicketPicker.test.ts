import type { SuperTicket } from "@deskfleet/protocol/super-agent"
import { mount } from "@vue/test-utils"
import { expect, test } from "vitest"
import { i18n } from "../../i18n/index.ts"
import WorkspaceTicketPicker from "./WorkspaceTicketPicker.vue"

const makeTicket = (id: string, title: string, accentSlot?: number): SuperTicket => ({
  id,
  title,
  scope: title,
  summary: "",
  provider: "codex",
  updatedAt: "2026-12-02T12:00:00.000Z",
  ...(accentSlot !== undefined ? { accentSlot } : {}),
})

test("renders colored ticket options in multiple mode with explicit label/input association and supports toggling and clearing", async () => {
  const tickets = [
    makeTicket("t-a", "iOS 布局适配与长标题换行验证事项", 4),
    makeTicket("t-b", "真机验收", 18),
    makeTicket("t-c", "无配色槽事项"),
  ]
  const wrapper = mount(WorkspaceTicketPicker, {
    props: {
      tickets,
      modelValue: ["t-a"],
      mode: "multiple",
      label: "修改归属",
    },
    global: { plugins: [i18n] },
  })

  expect(wrapper.find("select").exists()).toBe(false)
  expect(wrapper.find("ul, ol").exists()).toBe(false)
  expect(wrapper.get("fieldset").attributes("data-ticket-picker-mode")).toBe("multiple")
  expect(wrapper.get("legend").text()).toBe("修改归属")

  const rows = wrapper.findAll("[data-ticket-picker-row]")
  expect(rows).toHaveLength(3)
  for (const row of rows) {
    const input = row.get("input")
    expect(input.attributes("type")).toBe("checkbox")
    expect(row.attributes("for")).toBe(input.attributes("id"))
  }

  expect(wrapper.get('[data-ticket-picker-option="t-a"] + [data-ticket-picker-title]').attributes("data-sa-accent-slot")).toBe("4")
  expect(wrapper.get('[data-ticket-picker-option="t-b"] + [data-ticket-picker-title]').attributes("data-sa-accent-slot")).toBe("18")
  expect(wrapper.get('[data-ticket-picker-option="t-c"] + [data-ticket-picker-title]').attributes("data-sa-accent-slot")).toBeUndefined()
  expect(wrapper.get('[data-ticket-picker-option="t-a"] + [data-ticket-picker-title]').classes()).not.toContain("truncate")

  expect((wrapper.get<HTMLInputElement>('[data-ticket-picker-option="t-a"]').element).checked).toBe(true)
  expect((wrapper.get<HTMLInputElement>('[data-ticket-picker-option="t-b"]').element).checked).toBe(false)

  // Add second ticket
  await wrapper.get('[data-ticket-picker-option="t-b"]').trigger("change")
  expect(wrapper.emitted("update:modelValue")?.[0]).toEqual([["t-a", "t-b"]])

  // Uncheck existing ticket -> cleared to empty
  await wrapper.get('[data-ticket-picker-option="t-a"]').trigger("change")
  expect(wrapper.emitted("update:modelValue")?.[1]).toEqual([[]])
})

test("renders radio options in single mode with shared group name, touch target class, and empty/disabled handling", async () => {
  const tickets = [
    makeTicket("t-a", "事项 A", 5),
    makeTicket("t-b", "事项 B", 21),
  ]
  const wrapper = mount(WorkspaceTicketPicker, {
    props: {
      tickets,
      modelValue: [],
      mode: "single",
      label: "改派执行",
      touch: true,
    },
    global: { plugins: [i18n] },
  })

  expect(wrapper.get("fieldset").attributes("data-ticket-picker-mode")).toBe("single")
  const inputs = wrapper.findAll<HTMLInputElement>("input")
  expect(inputs).toHaveLength(2)
  expect(inputs[0]!.attributes("type")).toBe("radio")
  expect(inputs[1]!.attributes("type")).toBe("radio")
  expect(inputs[0]!.attributes("name")).toBeTruthy()
  expect(inputs[0]!.attributes("name")).toBe(inputs[1]!.attributes("name"))
  expect(wrapper.get("[data-ticket-picker-row]").classes()).toContain("ticket-picker-option-touch")

  await wrapper.get('[data-ticket-picker-option="t-b"]').trigger("change")
  expect(wrapper.emitted("update:modelValue")?.[0]).toEqual([["t-b"]])

  await wrapper.setProps({ modelValue: ["t-b"] })
  expect(wrapper.get<HTMLInputElement>('[data-ticket-picker-option="t-b"]').element.checked).toBe(true)
  expect(wrapper.get<HTMLInputElement>('[data-ticket-picker-option="t-a"]').element.checked).toBe(false)

  // Selecting another replaces selection instead of multi-selecting
  await wrapper.get('[data-ticket-picker-option="t-a"]').trigger("change")
  expect(wrapper.emitted("update:modelValue")?.[1]).toEqual([["t-a"]])

  // Disabled suppresses updates
  await wrapper.setProps({ disabled: true })
  await wrapper.get('[data-ticket-picker-option="t-b"]').trigger("change")
  expect(wrapper.emitted("update:modelValue")).toHaveLength(2)

  // Empty state renders emptyText
  await wrapper.setProps({ tickets: [], emptyText: "暂无事项" })
  expect(wrapper.find("[data-ticket-picker]").exists()).toBe(false)
  expect(wrapper.get("[data-ticket-picker-empty]").text()).toBe("暂无事项")
})
