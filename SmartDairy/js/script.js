// SmartDairy – Full working app logic (vanilla JS)
// - Milk entries (AM/PM, cow/buffalo, rate, auto-total)
// - Customers (code + name, add/edit/delete)
// - Dashboard + charts (Chart.js)
// - Reports + CSV + monthly bill table
// - Offline-ready (localStorage) and PWA SW registration stays in sw.js

document.addEventListener("DOMContentLoaded", () => {
    const STORAGE_KEYS = {
        customers: "customers",
        entries: "milkData",
        settings: "sd_settings_v1",
    };

    const state = {
        customers: [],
        entries: [],
        settings: {
            cardVisibility: {
                todayMilkCard: true,
                todayAmountCard: true,
                totalCustomersCard: true,
                quickActionsCard: true,
            },
            cloudSyncEnabled: false,
        },
    };

    // -----------------------------
    // Helpers
    // -----------------------------

    const $ = (id) => document.getElementById(id);
    const todayISO = () => new Date().toISOString().split("T")[0];
    const ymNow = () => new Date().toISOString().slice(0, 7);

    function safeUUID() {
        if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
        return `id_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    }

    function toNumber(val, fallback = 0) {
        const n = Number(val);
        return Number.isFinite(n) ? n : fallback;
    }

    function money(n) {
        return `₹${(toNumber(n, 0)).toFixed(2)}`;
    }

    function liters(n) {
        return `${(toNumber(n, 0)).toFixed(2)}`;
    }

    function setText(id, text) {
        const el = $(id);
        if (el) el.innerText = text;
    }

    function saveAll() {
        localStorage.setItem(STORAGE_KEYS.customers, JSON.stringify(state.customers));
        localStorage.setItem(STORAGE_KEYS.entries, JSON.stringify(state.entries));
        localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(state.settings));
    }

    function loadAll() {
        const rawCustomers = localStorage.getItem(STORAGE_KEYS.customers);
        const rawEntries = localStorage.getItem(STORAGE_KEYS.entries);
        const rawSettings = localStorage.getItem(STORAGE_KEYS.settings);

        const customers = rawCustomers ? JSON.parse(rawCustomers) : [];
        const entries = rawEntries ? JSON.parse(rawEntries) : [];
        const settings = rawSettings ? JSON.parse(rawSettings) : null;

        // Migrate old format: customers = ["name", ...]
        if (Array.isArray(customers) && customers.length && typeof customers[0] === "string") {
            state.customers = customers.map((name, idx) => ({
                id: safeUUID(),
                code: String(idx + 1).padStart(3, "0"),
                name,
                phone: "",
                defaultRate: 0,
                note: "",
                createdAt: Date.now(),
            }));
        } else {
            state.customers = Array.isArray(customers) ? customers : [];
        }

        // Migrate old format: entries = [{name,milk,rate,date,total}, ...]
        if (Array.isArray(entries) && entries.length && entries[0] && typeof entries[0].name === "string") {
            state.entries = entries.map((e) => {
                const customer = state.customers.find((c) => c.name === e.name) || null;
                return {
                    id: safeUUID(),
                    customerId: customer ? customer.id : "",
                    customerName: e.name,
                    date: e.date || todayISO(),
                    session: "AM",
                    animal: "cow",
                    milk: toNumber(e.milk, 0),
                    rate: toNumber(e.rate, 0),
                    total: toNumber(e.total, toNumber(e.milk, 0) * toNumber(e.rate, 0)),
                    createdAt: Date.now(),
                };
            });
        } else {
            state.entries = Array.isArray(entries) ? entries : [];
        }

        if (settings && typeof settings === "object") {
            state.settings = {
                ...state.settings,
                ...settings,
                cardVisibility: {
                    ...state.settings.cardVisibility,
                    ...(settings.cardVisibility || {}),
                },
            };
        }

        saveAll();
    }

    function findCustomerById(id) {
        return state.customers.find((c) => c.id === id) || null;
    }

    function getCustomerLabel(customer) {
        if (!customer) return "Unknown";
        const code = customer.code ? `[${customer.code}] ` : "";
        return `${code}${customer.name}`;
    }

    // -----------------------------
    // Modal utilities
    // -----------------------------

    function openModal(modalId) {
        const modal = $(modalId);
        if (!modal) return;
        modal.setAttribute("aria-hidden", "false");
    }

    function closeModal(modalId) {
        const modal = $(modalId);
        if (!modal) return;
        modal.setAttribute("aria-hidden", "true");
    }

    function initModals() {
        document.querySelectorAll("[data-open-modal]").forEach((btn) => {
            btn.addEventListener("click", () => openModal(btn.getAttribute("data-open-modal")));
        });

        document.querySelectorAll("[data-close-modal]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const modal = btn.closest(".modal");
                if (!modal) return;
                modal.setAttribute("aria-hidden", "true");
            });
        });

        document.addEventListener("keydown", (e) => {
            if (e.key !== "Escape") return;
            document.querySelectorAll('.modal[aria-hidden="false"]').forEach((m) => {
                m.setAttribute("aria-hidden", "true");
            });
        });
    }

    // Confirm dialog
    let confirmResolve = null;
    function confirmDialog(message) {
        const msg = $("confirmModalMessage");
        if (msg) msg.innerText = message || "Are you sure?";
        openModal("confirmModal");
        return new Promise((resolve) => {
            confirmResolve = resolve;
        });
    }

    function initConfirmModal() {
        const yes = $("confirmModalYes");
        if (yes) {
            yes.addEventListener("click", () => {
                closeModal("confirmModal");
                if (confirmResolve) confirmResolve(true);
                confirmResolve = null;
            });
        }

        // "No" is handled by data-close-modal button.
        document.querySelectorAll("#confirmModal [data-close-modal]").forEach((btn) => {
            btn.addEventListener("click", () => {
                if (confirmResolve) confirmResolve(false);
                confirmResolve = null;
            });
        });
    }

    // -----------------------------
    // Navigation + "More" menu
    // -----------------------------

    const views = document.querySelectorAll(".view");
    const navLinks = document.querySelectorAll(".nav-link[data-view]");
    const moreToggle = $("navMoreToggle");
    const moreMenu = $("navMoreMenu");

    const viewMeta = {
        entriesView: {
            title: "Milk Entry",
            subtitle: "Quickly add today’s milk collection",
        },
        dashboardView: {
            title: "Dashboard",
            subtitle: "Today’s collection and quick insights",
        },
        customersView: {
            title: "Customers",
            subtitle: "Manage customers and view history",
        },
        reportsView: {
            title: "Reports",
            subtitle: "Monthly totals, CSV and bills",
        },
        analyticsView: {
            title: "Analytics",
            subtitle: "Charts for milk trends and contribution",
        },
        settingsView: {
            title: "Settings",
            subtitle: "Card visibility, backup/restore and sync",
        },
    };

    function switchView(targetId) {
        views.forEach((v) => {
            v.classList.toggle("view--active", v.id === targetId);
        });

        navLinks.forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.view === targetId);
        });

        const meta = viewMeta[targetId];
        if (meta) {
            const t = document.querySelector(".topbar__title");
            const s = document.querySelector(".topbar__subtitle");
            if (t) t.innerText = meta.title;
            if (s) s.innerText = meta.subtitle;
        }
    }

    function initNav() {
        navLinks.forEach((btn) => {
            btn.addEventListener("click", () => {
                const target = btn.dataset.view;
                if (!target) return;
                switchView(target);
                if (moreMenu) moreMenu.classList.remove("nav-more__menu--open");

                // close mobile sidebar
                const sidebar = document.querySelector(".sidebar");
                sidebar?.classList.remove("sidebar--open");
            });
        });

        // quick action links
        document.querySelectorAll("[data-view-link]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const target = btn.getAttribute("data-view-link");
                if (!target) return;
                switchView(target);
            });
        });

        if (moreToggle && moreMenu) {
            moreToggle.addEventListener("click", () => {
                moreMenu.classList.toggle("nav-more__menu--open");
            });

            document.addEventListener("click", (e) => {
                if (!moreMenu.classList.contains("nav-more__menu--open")) return;
                if (!moreMenu.contains(e.target) && !moreToggle.contains(e.target)) {
                    moreMenu.classList.remove("nav-more__menu--open");
                }
            });
        }

        // mobile sidebar
        const mobileMenuToggle = $("mobileMenuToggle");
        mobileMenuToggle?.addEventListener("click", () => {
            const sidebar = document.querySelector(".sidebar");
            sidebar?.classList.toggle("sidebar--open");
        });

        // FAB opens entry modal
        $("fabAddEntry")?.addEventListener("click", () => {
            prepareEntryFormForNew();
            openModal("entryModal");
        });
    }

    // -----------------------------
    // Offline badge
    // -----------------------------

    function updateOfflineBadge() {
        const badge = $("offlineBadge");
        if (!badge) return;
        if (navigator.onLine) badge.classList.add("hidden");
        else badge.classList.remove("hidden");
    }

    // -----------------------------
    // Customers
    // -----------------------------

    function renderCustomerSelects() {
        const entryCustomer = $("entryCustomer");
        const filterCustomer = $("filterCustomer");

        const optionsHtml = [
            `<option value="">Select customer</option>`,
            ...state.customers
                .slice()
                .sort((a, b) => (a.code || "").localeCompare(b.code || ""))
                .map((c) => `<option value="${c.id}">${escapeHtml(getCustomerLabel(c))}</option>`),
        ].join("");

        if (entryCustomer) entryCustomer.innerHTML = optionsHtml;

        if (filterCustomer) {
            filterCustomer.innerHTML = [
                `<option value="">All customers</option>`,
                ...state.customers
                    .slice()
                    .sort((a, b) => (a.code || "").localeCompare(b.code || ""))
                    .map((c) => `<option value="${c.id}">${escapeHtml(getCustomerLabel(c))}</option>`),
            ].join("");
        }
    }

    function prepareCustomerFormForNew() {
        $("customerModalTitle").innerText = "Add Customer";
        $("customerId").value = "";
        $("customerName").value = "";
        $("customerPhone").value = "";
        $("customerRate").value = "";
        $("customerNote").value = "";
    }

    function openCustomerEdit(customerId) {
        const c = findCustomerById(customerId);
        if (!c) return;
        $("customerModalTitle").innerText = "Edit Customer";
        $("customerId").value = c.id;
        $("customerName").value = c.name || "";
        $("customerPhone").value = c.phone || "";
        $("customerRate").value = (c.defaultRate ?? "");
        $("customerNote").value = c.note || "";
        openModal("customerModal");
    }

    function renderCustomersTable() {
        const tbody = $("customersTableBody");
        if (!tbody) return;

        const q = ($("customerSearch")?.value || "").trim().toLowerCase();
        const customers = state.customers
            .slice()
            .sort((a, b) => (a.code || "").localeCompare(b.code || ""));

        const filtered = q
            ? customers.filter((c) => {
                const hay = `${c.code || ""} ${c.name || ""} ${c.phone || ""}`.toLowerCase();
                return hay.includes(q);
            })
            : customers;

        tbody.innerHTML = filtered
            .map((c) => {
                return `
                <tr data-customer-row="${c.id}">
                    <td>${escapeHtml(getCustomerLabel(c))}</td>
                    <td>${escapeHtml(c.phone || "")}</td>
                    <td>${money(c.defaultRate || 0)}</td>
                    <td style="white-space:nowrap;">
                        <button class="icon-button" data-customer-action="edit" data-id="${c.id}" title="Edit">
                            <i class="bx bx-edit"></i>
                        </button>
                        <button class="icon-button" data-customer-action="delete" data-id="${c.id}" title="Delete">
                            <i class="bx bx-trash"></i>
                        </button>
                    </td>
                </tr>
            `;
            })
            .join("");
    }

    function showCustomerDetailsPanel(customerId) {
        const panel = $("customerDetailsPanel");
        if (!panel) return;
        const c = findCustomerById(customerId);
        if (!c) {
            panel.innerHTML = `<p class="empty-state">Select a customer to see history.</p>`;
            return;
        }

        const entries = state.entries
            .filter((e) => e.customerId === c.id)
            .slice()
            .sort((a, b) => (a.date < b.date ? 1 : -1));

        const totalMilk = entries.reduce((acc, e) => acc + toNumber(e.milk, 0), 0);
        const totalAmount = entries.reduce((acc, e) => acc + toNumber(e.total, 0), 0);

        const last10 = entries.slice(0, 10);

        panel.innerHTML = `
            <div style="display:flex; justify-content:space-between; gap:0.75rem; flex-wrap:wrap; margin-bottom:0.6rem;">
                <div>
                    <div style="font-weight:600;">${escapeHtml(getCustomerLabel(c))}</div>
                    <div style="color:var(--sd-text-soft); font-size:0.82rem;">${escapeHtml(c.phone || "")}</div>
                </div>
                <div style="text-align:right;">
                    <div style="font-size:0.82rem; color:var(--sd-text-soft);">Total</div>
                    <div style="font-weight:600;">${liters(totalMilk)} L • ${money(totalAmount)}</div>
                </div>
            </div>
            <div style="display:flex; gap:0.5rem; flex-wrap:wrap; margin-bottom:0.75rem;">
                <span class="badge"><i class="bx bx-droplet"></i> ${liters(totalMilk)} L</span>
                <span class="badge"><i class="bx bx-rupee"></i> ${money(totalAmount)}</span>
                <span class="badge"><i class="bx bx-receipt"></i> ${entries.length} entries</span>
            </div>
            <div style="font-weight:600; margin-bottom:0.4rem;">Recent entries</div>
            <ul class="list list--striped">
                ${
                    last10.length
                        ? last10
                            .map((e) => `<li>${escapeHtml(e.date)} • ${escapeHtml(e.session)} • ${escapeHtml(e.animal)} • ${liters(e.milk)} L • ${money(e.total)}</li>`)
                            .join("")
                        : `<li>No entries yet.</li>`
                }
            </ul>
        `;
    }

    function initCustomers() {
        // "Add Customer" buttons
        document.querySelectorAll('[data-open-modal="customerModal"]').forEach((btn) => {
            btn.addEventListener("click", () => prepareCustomerFormForNew());
        });

        $("saveCustomerButton")?.addEventListener("click", () => {
            const id = $("customerId").value;
            const name = ($("customerName").value || "").trim();
            const phone = ($("customerPhone").value || "").trim();
            const defaultRate = toNumber($("customerRate").value, 0);
            const note = ($("customerNote").value || "").trim();

            if (!name) {
                alert("Customer name is required.");
                return;
            }

            if (id) {
                const c = findCustomerById(id);
                if (!c) return;
                c.name = name;
                c.phone = phone;
                c.defaultRate = defaultRate;
                c.note = note;
            } else {
                const nextCode = String(state.customers.length + 1).padStart(3, "0");
                state.customers.push({
                    id: safeUUID(),
                    code: nextCode,
                    name,
                    phone,
                    defaultRate,
                    note,
                    createdAt: Date.now(),
                });
            }

            saveAll();
            renderCustomerSelects();
            renderCustomersTable();
            updateAllDerivedViews();
            closeModal("customerModal");
        });

        $("customerSearch")?.addEventListener("input", () => renderCustomersTable());

        $("customersTableBody")?.addEventListener("click", async (e) => {
            const actionBtn = e.target.closest("[data-customer-action]");
            const row = e.target.closest("tr[data-customer-row]");

            if (actionBtn) {
                const action = actionBtn.getAttribute("data-customer-action");
                const id = actionBtn.getAttribute("data-id");

                if (action === "edit") {
                    openCustomerEdit(id);
                } else if (action === "delete") {
                    const ok = await confirmDialog("Delete this customer? (Entries will remain but may show as Unknown)");
                    if (!ok) return;
                    state.customers = state.customers.filter((c) => c.id !== id);
                    saveAll();
                    renderCustomerSelects();
                    renderCustomersTable();
                    showCustomerDetailsPanel("");
                    updateAllDerivedViews();
                }
                return;
            }

            if (row) {
                showCustomerDetailsPanel(row.getAttribute("data-customer-row"));
            }
        });
    }

    // -----------------------------
    // Entries
    // -----------------------------

    function prepareEntryFormForNew() {
        $("entryModalTitle").innerText = "Milk Entry";
        $("entryId").value = "";

        const dateInput = $("entryDate");
        if (dateInput) {
            dateInput.value = todayISO();
            dateInput.max = todayISO();
        }

        $("entrySession").value = "AM";
        $("entryAnimal").value = "cow";
        $("entryMilk").value = "";

        // pick default rate from selected customer (if any)
        const customerId = $("entryCustomer").value;
        const c = customerId ? findCustomerById(customerId) : null;
        $("entryRate").value = c?.defaultRate ? String(c.defaultRate) : "";
        updateEntryTotal();
    }

    function updateEntryTotal() {
        const milk = toNumber($("entryMilk")?.value, 0);
        const rate = toNumber($("entryRate")?.value, 0);
        const total = milk * rate;
        const out = $("entryTotal");
        if (out) out.value = money(total);
    }

    function setEntryFormFromEntry(entryId) {
        const e = state.entries.find((x) => x.id === entryId);
        if (!e) return;
        $("entryId").value = e.id;
        $("entryCustomer").value = e.customerId || "";
        $("entryDate").value = e.date || todayISO();
        $("entrySession").value = e.session || "AM";
        $("entryAnimal").value = e.animal || "cow";
        $("entryMilk").value = String(toNumber(e.milk, 0));
        $("entryRate").value = String(toNumber(e.rate, 0));
        $("entryTotal").value = money(toNumber(e.total, 0));
        openModal("entryModal");
    }

    function filteredEntries() {
        const customerId = $("filterCustomer")?.value || "";
        const month = $("filterMonth")?.value || "";
        return state.entries.filter((e) => {
            if (customerId && e.customerId !== customerId) return false;
            if (month && !(e.date || "").startsWith(month)) return false;
            return true;
        });
    }

    function renderEntriesTable() {
        const tbody = $("entriesTableBody");
        if (!tbody) return;

        const list = filteredEntries()
            .slice()
            .sort((a, b) => (a.date < b.date ? 1 : -1));

        tbody.innerHTML = list
            .map((e) => {
                const c = findCustomerById(e.customerId);
                const customerLabel = c ? getCustomerLabel(c) : (e.customerName || "Unknown");
                return `
                <tr>
                    <td><input type="checkbox" class="entry-select" data-id="${e.id}" /></td>
                    <td>${escapeHtml(e.date || "")}</td>
                    <td>${escapeHtml(e.session || "")}</td>
                    <td>${escapeHtml(customerLabel)}</td>
                    <td>${escapeHtml(e.animal || "")}</td>
                    <td>${liters(e.milk)} </td>
                    <td>${money(e.rate)}</td>
                    <td>${money(e.total)}</td>
                    <td style="white-space:nowrap;">
                        <button class="icon-button" data-entry-action="edit" data-id="${e.id}" title="Edit">
                            <i class="bx bx-edit"></i>
                        </button>
                        <button class="icon-button" data-entry-action="delete" data-id="${e.id}" title="Delete">
                            <i class="bx bx-trash"></i>
                        </button>
                    </td>
                </tr>
            `;
            })
            .join("");
    }

    function initEntries() {
        const entryDate = $("entryDate");
        if (entryDate) {
            entryDate.max = todayISO();
        }

        $("entryMilk")?.addEventListener("input", updateEntryTotal);
        $("entryRate")?.addEventListener("input", updateEntryTotal);
        $("entryCustomer")?.addEventListener("change", () => {
            const c = findCustomerById($("entryCustomer").value);
            if (c && toNumber($("entryRate").value, 0) === 0) {
                $("entryRate").value = String(c.defaultRate || "");
            }
            updateEntryTotal();
        });

        // "New Entry" buttons should reset the form
        document.querySelectorAll('[data-open-modal="entryModal"]').forEach((btn) => {
            btn.addEventListener("click", () => prepareEntryFormForNew());
        });

        $("saveEntryButton")?.addEventListener("click", () => {
            const id = $("entryId").value;
            const customerId = $("entryCustomer").value;
            const date = $("entryDate").value;
            const session = $("entrySession").value;
            const animal = $("entryAnimal").value;
            const milk = toNumber($("entryMilk").value, 0);
            const rate = toNumber($("entryRate").value, 0);
            const total = milk * rate;

            if (!customerId) {
                alert("Please select a customer.");
                return;
            }
            if (!date) {
                alert("Please select a date.");
                return;
            }
            if (date > todayISO()) {
                alert("Future date entry is not allowed.");
                return;
            }
            if (milk <= 0) {
                alert("Milk quantity must be greater than 0.");
                return;
            }
            if (rate <= 0) {
                alert("Rate must be greater than 0.");
                return;
            }

            const customer = findCustomerById(customerId);
            const payload = {
                customerId,
                customerName: customer?.name || "",
                date,
                session,
                animal,
                milk,
                rate,
                total,
            };

            if (id) {
                const e = state.entries.find((x) => x.id === id);
                if (!e) return;
                Object.assign(e, payload);
            } else {
                state.entries.push({
                    id: safeUUID(),
                    ...payload,
                    createdAt: Date.now(),
                });
            }

            saveAll();
            renderEntriesTable();
            updateAllDerivedViews();
            closeModal("entryModal");
        });

        $("filterCustomer")?.addEventListener("change", renderEntriesTable);
        $("filterMonth")?.addEventListener("change", renderEntriesTable);

        $("selectAllEntries")?.addEventListener("change", (e) => {
            const checked = !!e.target.checked;
            document.querySelectorAll(".entry-select").forEach((cb) => (cb.checked = checked));
        });

        $("entriesTableBody")?.addEventListener("click", async (e) => {
            const btn = e.target.closest("[data-entry-action]");
            if (!btn) return;
            const action = btn.getAttribute("data-entry-action");
            const id = btn.getAttribute("data-id");

            if (action === "edit") {
                setEntryFormFromEntry(id);
            } else if (action === "delete") {
                const ok = await confirmDialog("Delete this entry?");
                if (!ok) return;
                state.entries = state.entries.filter((x) => x.id !== id);
                saveAll();
                renderEntriesTable();
                updateAllDerivedViews();
            }
        });

        $("bulkDeleteButton")?.addEventListener("click", async () => {
            const ids = Array.from(document.querySelectorAll(".entry-select:checked")).map((cb) => cb.getAttribute("data-id"));
            if (!ids.length) {
                alert("Select entries to delete.");
                return;
            }
            const ok = await confirmDialog(`Delete ${ids.length} selected entries?`);
            if (!ok) return;
            state.entries = state.entries.filter((e) => !ids.includes(e.id));
            saveAll();
            renderEntriesTable();
            updateAllDerivedViews();
        });
    }

    // -----------------------------
    // Dashboard + charts
    // -----------------------------

    let chartMonthly = null;
    let chartDaily = null;
    let chartContribution = null;

    function initCharts() {
        const monthlyCtx = $("monthlyMilkChart");
        const dailyCtx = $("dailyMilkChart");
        const contribCtx = $("customerContributionChart");

        if (monthlyCtx) {
            chartMonthly = new Chart(monthlyCtx, {
                type: "bar",
                data: { labels: [], datasets: [] },
                options: {
                    responsive: true,
                    plugins: { legend: { display: false } },
                    scales: { x: { grid: { display: false } }, y: { beginAtZero: true } },
                },
            });
        }

        if (dailyCtx) {
            chartDaily = new Chart(dailyCtx, {
                type: "line",
                data: { labels: [], datasets: [] },
                options: {
                    responsive: true,
                    plugins: { legend: { display: false } },
                    elements: { point: { radius: 2 } },
                },
            });
        }

        if (contribCtx) {
            chartContribution = new Chart(contribCtx, {
                type: "doughnut",
                data: { labels: [], datasets: [] },
                options: {
                    responsive: true,
                    plugins: {
                        legend: { position: "bottom" },
                    },
                },
            });
        }
    }

    function updateDashboard() {
        const today = todayISO();
        const todaysEntries = state.entries.filter((e) => e.date === today);
        const todayMilk = todaysEntries.reduce((acc, e) => acc + toNumber(e.milk, 0), 0);
        const todayAmount = todaysEntries.reduce((acc, e) => acc + toNumber(e.total, 0), 0);

        setText("todayMilk", liters(todayMilk));
        setText("todayAmount", (toNumber(todayAmount, 0)).toFixed(2));
        setText("totalCustomers", String(state.customers.length));

        // Top customers (current month)
        const month = ymNow();
        const monthEntries = state.entries.filter((e) => (e.date || "").startsWith(month));
        const map = new Map();
        for (const e of monthEntries) {
            map.set(e.customerId, (map.get(e.customerId) || 0) + toNumber(e.milk, 0));
        }
        const top = Array.from(map.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5);

        const list = $("topCustomersList");
        if (list) {
            list.innerHTML = top.length
                ? top.map(([cid, qty]) => {
                    const c = findCustomerById(cid);
                    return `<li>${escapeHtml(getCustomerLabel(c))} • ${liters(qty)} L</li>`;
                }).join("")
                : `<li>No data for this month.</li>`;
        }

        // Update charts
        updateCharts();
    }

    function updateCharts() {
        const now = new Date();
        const year = now.getFullYear();

        // Monthly (Jan-Dec current year)
        if (chartMonthly) {
            const labels = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
            const totals = labels.map((_, idx) => {
                const ym = `${year}-${String(idx + 1).padStart(2, "0")}`;
                return state.entries
                    .filter((e) => (e.date || "").startsWith(ym))
                    .reduce((acc, e) => acc + toNumber(e.milk, 0), 0);
            });

            chartMonthly.data.labels = labels;
            chartMonthly.data.datasets = [{
                label: "Milk (L)",
                data: totals,
                backgroundColor: "rgba(34, 197, 94, 0.55)",
                borderRadius: 10,
            }];
            chartMonthly.update();
        }

        // Daily (current month)
        if (chartDaily) {
            const ym = ymNow();
            const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
            const labels = Array.from({ length: daysInMonth }, (_, i) => String(i + 1));
            const totals = labels.map((d) => {
                const date = `${ym}-${String(d).padStart(2, "0")}`;
                return state.entries
                    .filter((e) => e.date === date)
                    .reduce((acc, e) => acc + toNumber(e.milk, 0), 0);
            });

            chartDaily.data.labels = labels;
            chartDaily.data.datasets = [{
                label: "Milk (L)",
                data: totals,
                borderColor: "rgba(22, 163, 74, 1)",
                backgroundColor: "rgba(22, 163, 74, 0.15)",
                fill: true,
                tension: 0.35,
            }];
            chartDaily.update();
        }

        // Contribution (current month)
        if (chartContribution) {
            const month = ymNow();
            const monthEntries = state.entries.filter((e) => (e.date || "").startsWith(month));
            const map = new Map();
            for (const e of monthEntries) {
                map.set(e.customerId, (map.get(e.customerId) || 0) + toNumber(e.milk, 0));
            }
            const pairs = Array.from(map.entries()).sort((a, b) => b[1] - a[1]).slice(0, 8);

            const colors = ["#22c55e","#16a34a","#4ade80","#84cc16","#0ea5e9","#14b8a6","#f59e0b","#ef4444"];
            chartContribution.data.labels = pairs.map(([cid]) => {
                const c = findCustomerById(cid);
                return c ? `${c.code || ""}-${c.name}` : "Unknown";
            });
            chartContribution.data.datasets = [{
                data: pairs.map(([, qty]) => qty),
                backgroundColor: pairs.map((_, i) => colors[i % colors.length]),
            }];
            chartContribution.update();
        }
    }

    // Dashboard cards visibility settings
    function applyDashboardCardVisibility() {
        document.querySelectorAll("[data-card-key]").forEach((card) => {
            const key = card.getAttribute("data-card-key");
            const visible = state.settings.cardVisibility[key] !== false;
            card.style.display = visible ? "" : "none";
        });
    }

    function initDashboardSettings() {
        document.querySelectorAll("[data-card-toggle]").forEach((cb) => {
            const key = cb.getAttribute("data-card-toggle");
            cb.checked = state.settings.cardVisibility[key] !== false;
            cb.addEventListener("change", () => {
                state.settings.cardVisibility[key] = cb.checked;
                saveAll();
                applyDashboardCardVisibility();
            });
        });
    }

    // -----------------------------
    // Reports
    // -----------------------------

    function monthlyEntries(month) {
        if (!month) return [];
        return state.entries.filter((e) => (e.date || "").startsWith(month));
    }

    function renderMonthlyReport(month) {
        const list = monthlyEntries(month);
        const milkTotal = list.reduce((acc, e) => acc + toNumber(e.milk, 0), 0);
        const amountTotal = list.reduce((acc, e) => acc + toNumber(e.total, 0), 0);

        setText("monthMilk", liters(milkTotal));
        setText("monthAmount", (toNumber(amountTotal, 0)).toFixed(2));
        setText("monthEntries", String(list.length));

        // monthly bill per customer
        const map = new Map();
        for (const e of list) {
            const current = map.get(e.customerId) || { milk: 0, amount: 0 };
            current.milk += toNumber(e.milk, 0);
            current.amount += toNumber(e.total, 0);
            map.set(e.customerId, current);
        }
        const rows = Array.from(map.entries())
            .map(([cid, totals]) => {
                const c = findCustomerById(cid);
                return {
                    label: getCustomerLabel(c),
                    milk: totals.milk,
                    amount: totals.amount,
                };
            })
            .sort((a, b) => b.amount - a.amount);

        const tbody = $("monthlyBillTableBody");
        if (tbody) {
            tbody.innerHTML = rows.length
                ? rows.map((r) => `
                    <tr>
                        <td>${escapeHtml(r.label)}</td>
                        <td>${liters(r.milk)}</td>
                        <td>${money(r.amount)}</td>
                    </tr>
                `).join("")
                : `<tr><td colspan="3">No entries for selected month.</td></tr>`;
        }
    }

    function downloadMonthlyCSV(month) {
        const list = monthlyEntries(month);
        const header = "CustomerCode,CustomerName,Date,Session,Animal,Milk(L),Rate,Total\n";
        const lines = list.map((e) => {
            const c = findCustomerById(e.customerId);
            const code = c?.code || "";
            const name = c?.name || e.customerName || "";
            return [
                csvEscape(code),
                csvEscape(name),
                csvEscape(e.date || ""),
                csvEscape(e.session || ""),
                csvEscape(e.animal || ""),
                csvEscape(liters(e.milk)),
                csvEscape(toNumber(e.rate, 0).toFixed(2)),
                csvEscape(toNumber(e.total, 0).toFixed(2)),
            ].join(",");
        });
        const csv = header + lines.join("\n");

        const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `smartdairy_${month || "report"}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
    }

    function initReports() {
        const monthInput = $("reportMonth");
        if (monthInput && !monthInput.value) monthInput.value = ymNow();

        $("showMonthlyReportButton")?.addEventListener("click", () => {
            const m = monthInput?.value || "";
            if (!m) {
                alert("Please select month.");
                return;
            }
            renderMonthlyReport(m);
        });

        $("downloadCSVButton")?.addEventListener("click", () => {
            const m = monthInput?.value || "";
            downloadMonthlyCSV(m);
        });

        $("generateBillButton")?.addEventListener("click", () => {
            const m = monthInput?.value || "";
            if (!m) {
                alert("Please select month.");
                return;
            }
            renderMonthlyReport(m);
            alert("Monthly bill table generated below.");
        });
    }

    // -----------------------------
    // Settings (backup / restore)
    // -----------------------------

    function initSettings() {
        // cloud sync toggle (UI only for now)
        const cloud = $("settingsCloudSync");
        if (cloud) {
            cloud.checked = !!state.settings.cloudSyncEnabled;
            cloud.addEventListener("change", () => {
                state.settings.cloudSyncEnabled = cloud.checked;
                saveAll();
                $("syncStatus").innerHTML = cloud.checked
                    ? `<i class="bx bx-cloud"></i> Cloud enabled`
                    : `<i class="bx bx-cloud"></i> Sync idle`;
            });
        }

        $("backupDataButton")?.addEventListener("click", () => {
            const payload = {
                customers: state.customers,
                entries: state.entries,
                settings: state.settings,
                exportedAt: new Date().toISOString(),
                version: 1,
            };
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
            const link = document.createElement("a");
            link.href = URL.createObjectURL(blob);
            link.download = `smartdairy_backup_${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(link);
            link.click();
            link.remove();
        });

        $("restoreDataInput")?.addEventListener("change", async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            const text = await file.text();
            let data = null;
            try {
                data = JSON.parse(text);
            } catch {
                alert("Invalid backup file.");
                return;
            }
            const ok = await confirmDialog("Restore data from backup? This will replace current local data.");
            if (!ok) return;

            state.customers = Array.isArray(data.customers) ? data.customers : [];
            state.entries = Array.isArray(data.entries) ? data.entries : [];
            state.settings = {
                ...state.settings,
                ...(data.settings || {}),
                cardVisibility: {
                    ...state.settings.cardVisibility,
                    ...((data.settings || {}).cardVisibility || {}),
                },
            };

            saveAll();
            renderAll();
            alert("Data restored.");
        });
    }

    // -----------------------------
    // Utilities (escape)
    // -----------------------------

    function escapeHtml(str) {
        return String(str ?? "")
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#039;");
    }

    function csvEscape(val) {
        const s = String(val ?? "");
        if (/[",\n]/.test(s)) return `"${s.replaceAll('"', '""')}"`;
        return s;
    }

    // -----------------------------
    // Render orchestration
    // -----------------------------

    function updateAllDerivedViews() {
        applyDashboardCardVisibility();
        updateDashboard();
        renderCustomersTable();
        renderEntriesTable();
        // keep reports numbers in sync if month is selected
        const m = $("reportMonth")?.value || "";
        if (m) renderMonthlyReport(m);
    }

    function renderAll() {
        renderCustomerSelects();
        renderCustomersTable();
        renderEntriesTable();
        applyDashboardCardVisibility();
        updateDashboard();
    }

    // -----------------------------
    // Init
    // -----------------------------

    loadAll();
    initModals();
    initConfirmModal();
    initNav();
    initCustomers();
    initEntries();
    initCharts();
    initReports();
    initSettings();
    initDashboardSettings();

    // Defaults for filters
    const fm = $("filterMonth");
    if (fm && !fm.value) fm.value = ymNow();

    updateOfflineBadge();
    window.addEventListener("online", () => {
        updateOfflineBadge();
        $("syncStatus").innerHTML = `<i class="bx bx-cloud"></i> Online`;
    });
    window.addEventListener("offline", () => {
        updateOfflineBadge();
        $("syncStatus").innerHTML = `<i class="bx bx-cloud"></i> Offline`;
    });

    renderAll();
});