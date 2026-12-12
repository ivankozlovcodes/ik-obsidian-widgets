"use strict";

// Small prompt helpers built on Obsidian's own Modal and FuzzySuggestModal.
// Commands accept { prompts } so tests can pass scripted answers instead.

function createPrompts(app, obsidian) {
  const { Modal, FuzzySuggestModal } = obsidian;

  function inputPrompt(header, placeholder = "", value = "") {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        resolve(v);
      };

      class InputModal extends Modal {
        onOpen() {
          this.titleEl.setText(String(header || ""));
          const form = this.contentEl.createEl("form");
          form.style.cssText = "display: flex; flex-direction: column; gap: 10px; margin-top: 4px;";
          const input = form.createEl("input", {
            type: "text",
            value: String(value ?? ""),
            attr: { placeholder: String(placeholder || "") },
          });
          input.style.cssText = "width: 100%; box-sizing: border-box;";
          const row = form.createDiv();
          row.style.cssText = "display: flex; justify-content: flex-end; gap: 8px;";
          const cancelBtn = row.createEl("button", { text: "Cancel", attr: { type: "button" } });
          const okBtn = row.createEl("button", { text: "OK", attr: { type: "submit" } });
          okBtn.addClass("mod-cta");
          cancelBtn.addEventListener("click", () => {
            finish(null);
            this.close();
          });
          form.addEventListener("submit", (ev) => {
            ev.preventDefault();
            finish(input.value);
            this.close();
          });
          input.focus();
          input.select();
        }
        onClose() {
          this.contentEl.empty();
          finish(null);
        }
      }

      new InputModal(app).open();
    });
  }

  function suggester(displayItems, actualItems, placeholder = "") {
    const labels = Array.isArray(displayItems) ? displayItems : [];
    const values = Array.isArray(actualItems) ? actualItems : labels;
    const entries = labels.map((label, i) => ({ label: String(label ?? ""), value: values[i] }));

    return new Promise((resolve) => {
      let settled = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        resolve(v);
      };

      class PickerModal extends FuzzySuggestModal {
        constructor() {
          super(app);
          if (placeholder) this.setPlaceholder(String(placeholder));
        }
        getItems() {
          return entries;
        }
        getItemText(item) {
          return item.label;
        }
        onChooseItem(item) {
          finish(item.value);
        }
        onClose() {
          // FuzzySuggestModal calls onClose before onChooseItem on selection.
          setTimeout(() => finish(undefined), 0);
        }
      }

      new PickerModal().open();
    });
  }

  function yesNoPrompt(header, text = "") {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        resolve(Boolean(v));
      };

      class ConfirmModal extends Modal {
        onOpen() {
          this.titleEl.setText(String(header || ""));
          if (text) this.contentEl.createEl("p", { text: String(text) });
          const row = this.contentEl.createDiv();
          row.style.cssText = "display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px;";
          const noBtn = row.createEl("button", { text: "No", attr: { type: "button" } });
          const yesBtn = row.createEl("button", { text: "Yes", attr: { type: "button" } });
          yesBtn.addClass("mod-cta");
          noBtn.addEventListener("click", () => {
            finish(false);
            this.close();
          });
          yesBtn.addEventListener("click", () => {
            finish(true);
            this.close();
          });
          yesBtn.focus();
        }
        onClose() {
          this.contentEl.empty();
          finish(false);
        }
      }

      new ConfirmModal(app).open();
    });
  }

  return { inputPrompt, suggester, yesNoPrompt };
}

module.exports = { createPrompts };
