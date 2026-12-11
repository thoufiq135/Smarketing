
import React, { useEffect, useMemo, useState } from "react";

// ============================================================
// CONFIGURATION
// ============================================================

const API_BASE =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:2200";

const API = {
  campaigns: "/campagin",
  cities: "/createCity",
  campaignCities: (id) => `/cities/${id}`,
  cityEmployees: (campaignId, cityId) =>
    `/Mcities/campaigns/${campaignId}/cities/${cityId}/employees`,
  employees: "/employees",
  categories: "/api/target-categories",
  targets: "/api/targets",
  assignments: "/api/target-assignments",
};

const STEPS = [
  "Campaign",
  "Cities",
  "Employees",
  "Targets",
  "Assignments",
  "Review",
];

const emptyCity = () => ({
  city_id: "",
  city_name: "",
  state_name: "Andhra Pradesh",
  planned_days: 1,
  employee_ids: [],
});

const emptyTarget = () => ({
  existing: false,
  target_id: "",
  target_name: "",
  category_id: "",
  city_index: "",
  address: "",
  latitude: "",
  longitude: "",
  allowed_radius: 100,
});

const emptyAssignment = () => ({
  target_index: "",
  employee_id: "",
  scheduled_date: "",
  planned_start_time: "09:00",
  planned_end_time: "10:00",
  instructions: "",
});

// ============================================================
// API HELPERS
// ============================================================

function getToken() {
  return localStorage.getItem("hrmToken") || "";
}

async function apiRequest(endpoint, method = "GET", body = null) {
  const token = getToken();

  const response = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token
        ? { Authorization: `Bearer ${token}` }
        : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const text = await response.text();

  let result = {};

  try {
    result = text ? JSON.parse(text) : {};
  } catch {
    result = { message: text };
  }

  if (!response.ok || result.success === false) {
    throw new Error(
      result.message ||
      result.error ||
      `Request failed: ${response.status}`
    );
  }

  return result;
}

function getArray(result, keys = []) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.data)) return result.data;
  if (Array.isArray(result?.data?.rows)) return result.data.rows;

  for (const key of [
    ...keys,
    "employees",
    "cities",
    "categories",
    "targets",
    "rows",
  ]) {
    if (Array.isArray(result?.[key])) {
      return result[key];
    }
  }

  return [];
}

function getCreatedRecord(result, keys = []) {
  if (result?.data && !Array.isArray(result.data)) {
    return result.data;
  }

  for (const key of keys) {
    if (result?.[key] && !Array.isArray(result[key])) {
      return result[key];
    }
  }

  return result;
}

// ============================================================
// REUSABLE UI
// ============================================================

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100";

const labelClass =
  "mb-1.5 block text-sm font-medium text-slate-700";

const cardClass =
  "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm";

function Field({ label, children, className = "" }) {
  return (
    <div className={className}>
      <label className={labelClass}>{label}</label>
      {children}
    </div>
  );
}

function SectionTitle({ title, description, action }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-bold text-slate-900">
          {title}
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          {description}
        </p>
      </div>
      {action}
    </div>
  );
}

function AddButton({ children, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
    >
      + {children}
    </button>
  );
}

function RemoveButton({ onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-lg px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
    >
      Remove
    </button>
  );
}

function PrimaryButton({
  children,
  onClick,
  disabled = false,
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

// ============================================================
// MAIN COMPONENT
// ============================================================

export default function CreateCampaign() {
  const [step, setStep] = useState(0);

  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [completedCampaignId, setCompletedCampaignId] =
    useState("");

  // Campaign details
  const [campaign, setCampaign] = useState({
    name: "",
    description: "",
    product_name: "",
    start_date: "",
    end_date: "",
    status: "DRAFT",
  });

  // Master data
  const [citiesList, setCitiesList] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [categories, setCategories] = useState([]);
  const [existingTargets, setExistingTargets] = useState([]);

  // Campaign configuration
  const [cities, setCities] = useState([emptyCity()]);
  const [targets, setTargets] = useState([emptyTarget()]);
  const [assignments, setAssignments] = useState([
    emptyAssignment(),
  ]);

  // Category form
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryDescription, setNewCategoryDescription] =
    useState("");

  // ============================================================
  // LOAD INITIAL DATA
  // ============================================================

  async function loadInitialData() {
    setInitialLoading(true);
    setError("");

    const requests = [
      ["cities", API.cities],
      ["employees", API.employees],
      ["categories", API.categories],
      ["targets", API.targets],
    ];

    const results = await Promise.allSettled(
      requests.map(([, endpoint]) => apiRequest(endpoint))
    );

    results.forEach((result, index) => {
      const key = requests[index][0];

      if (result.status !== "fulfilled") {
        console.error(
          `Failed to load ${key}:`,
          result.reason
        );
        return;
      }

      const data = result.value;

      if (key === "cities") {
        setCitiesList(getArray(data));
      }

      if (key === "employees") {
        setEmployees(
          getArray(data).map((item) => item.employee || item)
        );
      }

      if (key === "categories") {
        setCategories(getArray(data));
      }

      if (key === "targets") {
        setExistingTargets(getArray(data));
      }
    });

    setInitialLoading(false);
  }

  useEffect(() => {
    loadInitialData();
  }, []);

  // ============================================================
  // FORM UPDATE HELPERS
  // ============================================================

  function updateCampaign(field, value) {
    setCampaign((prev) => ({
      ...prev,
      [field]: value,
    }));
  }

  function updateCity(index, field, value) {
    setCities((prev) =>
      prev.map((city, i) =>
        i === index
          ? { ...city, [field]: value }
          : city
      )
    );
  }

  function updateTarget(index, field, value) {
    setTargets((prev) =>
      prev.map((target, i) =>
        i === index
          ? { ...target, [field]: value }
          : target
      )
    );
  }

  function updateAssignment(index, field, value) {
    setAssignments((prev) =>
      prev.map((assignment, i) =>
        i === index
          ? { ...assignment, [field]: value }
          : assignment
      )
    );
  }

  function toggleCityEmployee(cityIndex, employeeId) {
    setCities((prev) =>
      prev.map((city, index) => {
        if (index !== cityIndex) return city;

        const exists = city.employee_ids.includes(employeeId);

        return {
          ...city,
          employee_ids: exists
            ? city.employee_ids.filter(
                (id) => id !== employeeId
              )
            : [...city.employee_ids, employeeId],
        };
      })
    );
  }

  function addCity() {
    setCities((prev) => [...prev, emptyCity()]);
  }

  function removeCity(index) {
    setCities((prev) =>
      prev.filter((_, i) => i !== index)
    );

    setTargets((prev) =>
      prev.map((target) => {
        if (target.city_index === "") return target;

        const selected = Number(target.city_index);

        if (selected === index) {
          return { ...target, city_index: "" };
        }

        if (selected > index) {
          return {
            ...target,
            city_index: String(selected - 1),
          };
        }

        return target;
      })
    );
  }

  function addTarget() {
    setTargets((prev) => [...prev, emptyTarget()]);
  }

  function removeTarget(index) {
    setTargets((prev) =>
      prev.filter((_, i) => i !== index)
    );

    setAssignments((prev) =>
      prev.map((assignment) => {
        if (assignment.target_index === "") {
          return assignment;
        }

        const selected = Number(assignment.target_index);

        if (selected === index) {
          return { ...assignment, target_index: "" };
        }

        if (selected > index) {
          return {
            ...assignment,
            target_index: String(selected - 1),
          };
        }

        return assignment;
      })
    );
  }

  function addAssignment() {
    setAssignments((prev) => [
      ...prev,
      emptyAssignment(),
    ]);
  }

  function removeAssignment(index) {
    setAssignments((prev) =>
      prev.filter((_, i) => i !== index)
    );
  }

  // ============================================================
  // CREATE CATEGORY
  // ============================================================

  async function createCategory() {
    if (!newCategoryName.trim()) {
      throw new Error("Enter a category name.");
    }

    const result = await apiRequest(
      API.categories,
      "POST",
      {
        category_name: newCategoryName.trim(),
        description: newCategoryDescription,
      }
    );

    const category = getCreatedRecord(result, ["category"]);

    if (!category?.id) {
      throw new Error(
        "Category was created, but its ID was not returned."
      );
    }

    setCategories((prev) => [...prev, category]);

    setNewCategoryName("");
    setNewCategoryDescription("");

    return category;
  }

  // ============================================================
  // RESOLVE CITY
  // ============================================================

  async function resolveCity(city) {
    if (city.city_id) return city.city_id;

    const existing = citiesList.find(
      (item) =>
        item.city_name?.trim().toLowerCase() ===
          city.city_name.trim().toLowerCase() &&
        item.state_name?.trim().toLowerCase() ===
          city.state_name.trim().toLowerCase()
    );

    if (existing) return existing.id;

    const result = await apiRequest(
      API.cities,
      "POST",
      {
        city_name: city.city_name.trim(),
        state_name: city.state_name.trim(),
      }
    );

    const created = getCreatedRecord(result, ["city"]);

    if (!created?.id) {
      throw new Error(
        `City "${city.city_name}" was created but its ID was not returned.`
      );
    }

    setCitiesList((prev) => [...prev, created]);

    return created.id;
  }

  // ============================================================
  // VALIDATION
  // ============================================================

  function validateCampaign() {
    if (!campaign.name.trim()) {
      return "Campaign name is required.";
    }

    if (!campaign.product_name.trim()) {
      return "Product name is required.";
    }

    if (!campaign.start_date || !campaign.end_date) {
      return "Campaign start and end dates are required.";
    }

    if (campaign.end_date < campaign.start_date) {
      return "End date cannot be before start date.";
    }

    return "";
  }

  function validateCities() {
    if (!cities.length) {
      return "Add at least one city.";
    }

    for (const city of cities) {
      if (!city.city_id && !city.city_name.trim()) {
        return "Select an existing city or enter a new city name.";
      }

      if (!city.state_name.trim()) {
        return "State name is required.";
      }

      if (Number(city.planned_days) < 1) {
        return "Planned days must be at least 1.";
      }

      if (!city.employee_ids.length) {
        return `Allocate at least one employee to ${
          city.city_name || "each city"
        }.`;
      }
    }

    return "";
  }

  function validateTargets() {
    if (!targets.length) {
      return "Add at least one target.";
    }

    for (const target of targets) {
      if (target.existing) {
        if (!target.target_id) {
          return "Select an existing target.";
        }
      } else {
        if (!target.target_name.trim()) {
          return "Target name is required.";
        }

        if (!target.category_id) {
          return "Select a target category.";
        }

        if (target.city_index === "") {
          return "Select the target city.";
        }

        if (
          (target.latitude && !target.longitude) ||
          (!target.latitude && target.longitude)
        ) {
          return "Enter both latitude and longitude.";
        }
      }
    }

    return "";
  }

  function validateAssignments() {
    if (!assignments.length) {
      return "Add at least one target assignment.";
    }

    for (const assignment of assignments) {
      if (assignment.target_index === "") {
        return "Select a target for every assignment.";
      }

      if (!assignment.employee_id) {
        return "Select an employee for every assignment.";
      }

      if (!assignment.scheduled_date) {
        return "Select a scheduled date.";
      }

      if (
        assignment.planned_start_time >=
        assignment.planned_end_time
      ) {
        return "Planned end time must be after start time.";
      }

      if (
        assignment.scheduled_date < campaign.start_date ||
        assignment.scheduled_date > campaign.end_date
      ) {
        return "Assignment date must be within the campaign dates.";
      }
    }

    return "";
  }

  function validateStep() {
    if (step === 0) return validateCampaign();
    if (step === 1) return validateCities();
    if (step === 2) return validateCities();
    if (step === 3) return validateTargets();
    if (step === 4) return validateAssignments();

    return "";
  }

  function nextStep() {
    const message = validateStep();

    if (message) {
      setError(message);
      return;
    }

    setError("");
    setSuccess("");
    setStep((prev) => Math.min(prev + 1, 5));
  }

  // ============================================================
  // SUBMIT COMPLETE CAMPAIGN
  // ============================================================

  async function submitCampaign() {
    setError("");
    setSuccess("");
    setLoading(true);

    try {
      const validations = [
        validateCampaign(),
        validateCities(),
        validateTargets(),
        validateAssignments(),
      ];

      const validationError = validations.find(Boolean);

      if (validationError) {
        throw new Error(validationError);
      }

      // STEP 1: CREATE CAMPAIGN

      const campaignResult = await apiRequest(
        API.campaigns,
        "POST",
        campaign
      );

      const createdCampaign = getCreatedRecord(
        campaignResult,
        ["campaign"]
      );

      const campaignId = createdCampaign?.id;

      if (!campaignId) {
        throw new Error(
          "Campaign created, but campaign ID was not returned."
        );
      }

      // STEP 2: CREATE OR RESOLVE CITIES

      const resolvedCities = [];

      for (const city of cities) {
        const cityId = await resolveCity(city);

        resolvedCities.push({
          ...city,
          city_id: cityId,
        });
      }

      // STEP 3: ATTACH CITIES TO CAMPAIGN

      await apiRequest(
        API.campaignCities(campaignId),
        "POST",
        {
          cities: resolvedCities.map((city) => ({
            city_id: city.city_id,
            planned_days: Number(city.planned_days),
          })),
        }
      );

      // STEP 4: ALLOCATE EMPLOYEES

      for (const city of resolvedCities) {
        await apiRequest(
          API.cityEmployees(campaignId, city.city_id),
          "POST",
          {
            employee_ids: city.employee_ids,
          }
        );
      }

      // STEP 5: CREATE OR REUSE TARGETS

      const resolvedTargets = [];

      for (const target of targets) {
        if (target.existing) {
          resolvedTargets.push({
            ...target,
            resolved_id: target.target_id,
          });

          continue;
        }

        const result = await apiRequest(
          API.targets,
          "POST",
          {
            target_name: target.target_name.trim(),
            category_id: target.category_id,
            city_id:
              resolvedCities[
                Number(target.city_index)
              ]?.city_id || null,
            address: target.address || null,
            latitude:
              target.latitude === ""
                ? null
                : Number(target.latitude),
            longitude:
              target.longitude === ""
                ? null
                : Number(target.longitude),
            allowed_radius: Number(
              target.allowed_radius || 100
            ),
          }
        );

        const createdTarget = getCreatedRecord(
          result,
          ["target"]
        );

        if (!createdTarget?.id) {
          throw new Error(
            `Target "${target.target_name}" was created but its ID was not returned.`
          );
        }

        resolvedTargets.push({
          ...target,
          resolved_id: createdTarget.id,
        });
      }

      // STEP 6: CREATE ASSIGNMENTS

      for (const assignment of assignments) {
        const targetId =
          resolvedTargets[
            Number(assignment.target_index)
          ]?.resolved_id;

        if (!targetId) {
          throw new Error(
            "Unable to resolve an assignment target."
          );
        }

        await apiRequest(
          API.assignments,
          "POST",
          {
            campaign_id: campaignId,
            target_id: targetId,
            employee_id: assignment.employee_id,
            team_id: null,
            scheduled_date: assignment.scheduled_date,
            scheduled_order: 1,
            planned_start_time:
              assignment.planned_start_time,
            planned_end_time:
              assignment.planned_end_time,
            instructions: assignment.instructions,
          }
        );
      }

      setCompletedCampaignId(campaignId);

      setSuccess(
        `Campaign successfully created! Campaign ID: ${campaignId}`
      );

      setStep(5);
    } catch (err) {
      console.error("Campaign creation error:", err);

      setError(
        err.message ||
          "Something went wrong while creating the campaign."
      );
    } finally {
      setLoading(false);
    }
  }

  // ============================================================
  // DISPLAY HELPERS
  // ============================================================

  const totalEmployees = useMemo(
    () =>
      new Set(
        cities.flatMap((city) => city.employee_ids)
      ).size,
    [cities]
  );

  function employeeName(id) {
    const employee = employees.find(
      (item) => item.id === id
    );

    return (
      employee?.full_name ||
      employee?.name ||
      employee?.employee_code ||
      id ||
      "Employee"
    );
  }

  function targetName(target) {
    if (!target) return "Target";

    if (target.existing) {
      return (
        existingTargets.find(
          (item) => item.id === target.target_id
        )?.target_name || "Existing target"
      );
    }

    return target.target_name || "New target";
  }

  // ============================================================
  // LOADING
  // ============================================================

  if (initialLoading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-center">
          <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-blue-100 border-t-blue-600" />
          <p className="mt-3 text-sm text-slate-500">
            Loading campaign configuration...
          </p>
        </div>
      </div>
    );
  }

  // ============================================================
  // PAGE
  // ============================================================

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 md:px-8">
      <div className="mx-auto max-w-6xl">

        {/* HEADER */}

        <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-600">
              <span className="h-2 w-2 rounded-full bg-blue-600" />
              SMarketing Management
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
              Create New Campaign
            </h1>

            <p className="mt-1 text-sm text-slate-500">
              Plan cities, allocate employees and organize field marketing visits.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-4 py-2">
            <p className="text-xs text-slate-500">
              Campaign status
            </p>

            <p className="mt-0.5 text-sm font-semibold text-amber-600">
              {campaign.status}
            </p>
          </div>
        </div>

        {/* PROGRESS */}

        <div className={`${cardClass} mb-6`}>
          <div className="flex items-center justify-between gap-2">
            {STEPS.map((name, index) => {
              const active = index === step;
              const completed = index < step;

              return (
                <button
                  type="button"
                  key={name}
                  onClick={() => {
                    if (index < step) {
                      setStep(index);
                      setError("");
                    }
                  }}
                  className="group flex flex-1 flex-col items-center gap-2"
                >
                  <div
                    className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold transition ${
                      active
                        ? "bg-blue-600 text-white ring-4 ring-blue-100"
                        : completed
                        ? "bg-emerald-500 text-white"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {completed ? "✓" : index + 1}
                  </div>

                  <span
                    className={`hidden text-xs font-medium sm:block ${
                      active
                        ? "text-blue-700"
                        : completed
                        ? "text-emerald-600"
                        : "text-slate-400"
                    }`}
                  >
                    {name}
                  </span>

                  <div
                    className={`h-1 w-full rounded-full ${
                      completed || active
                        ? "bg-blue-500"
                        : "bg-slate-100"
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* ALERTS */}

        {error && (
          <div className="mb-5 flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <span>{error}</span>

            <button
              type="button"
              onClick={() => setError("")}
              className="font-bold"
            >
              ×
            </button>
          </div>
        )}

        {success && (
          <div className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
            {success}
          </div>
        )}

        {/* ================================================== */}
        {/* STEP 1: CAMPAIGN */}
        {/* ================================================== */}

        {step === 0 && (
          <div className={cardClass}>
            <SectionTitle
              title="Campaign information"
              description="Enter the basic details of your marketing campaign."
            />

            <div className="grid gap-5 md:grid-cols-2">
              <Field label="Campaign name">
                <input
                  className={inputClass}
                  value={campaign.name}
                  onChange={(e) =>
                    updateCampaign("name", e.target.value)
                  }
                  placeholder="January School Marketing"
                />
              </Field>

              <Field label="Product name">
                <input
                  className={inputClass}
                  value={campaign.product_name}
                  onChange={(e) =>
                    updateCampaign(
                      "product_name",
                      e.target.value
                    )
                  }
                  placeholder="Stackenzo School Management Software"
                />
              </Field>

              <Field label="Start date">
                <input
                  type="date"
                  className={inputClass}
                  value={campaign.start_date}
                  onChange={(e) =>
                    updateCampaign(
                      "start_date",
                      e.target.value
                    )
                  }
                />
              </Field>

              <Field label="End date">
                <input
                  type="date"
                  className={inputClass}
                  min={campaign.start_date}
                  value={campaign.end_date}
                  onChange={(e) =>
                    updateCampaign(
                      "end_date",
                      e.target.value
                    )
                  }
                />
              </Field>

              <Field label="Campaign status">
                <select
                  className={inputClass}
                  value={campaign.status}
                  onChange={(e) =>
                    updateCampaign("status", e.target.value)
                  }
                >
                  <option value="DRAFT">Draft</option>
                  <option value="ACTIVE">Active</option>
                </select>
              </Field>

              <Field label="Description">
                <textarea
                  rows={3}
                  className={inputClass}
                  value={campaign.description}
                  onChange={(e) =>
                    updateCampaign(
                      "description",
                      e.target.value
                    )
                  }
                  placeholder="Describe the campaign objective..."
                />
              </Field>
            </div>
          </div>
        )}

        {/* ================================================== */}
        {/* STEP 2: CITIES */}
        {/* ================================================== */}

        {step === 1 && (
          <div className={cardClass}>
            <SectionTitle
              title="Campaign cities"
              description="Select existing cities or create new ones."
              action={
                <AddButton onClick={addCity}>
                  Add city
                </AddButton>
              }
            />

            <div className="space-y-4">
              {cities.map((city, index) => (
                <div
                  key={index}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div className="mb-4 flex justify-between">
                    <h3 className="font-semibold text-slate-800">
                      City {index + 1}
                    </h3>

                    {cities.length > 1 && (
                      <RemoveButton
                        onClick={() => removeCity(index)}
                      />
                    )}
                  </div>

                  <div className="grid gap-4 md:grid-cols-3">
                    <Field label="Select existing city">
                      <select
                        className={inputClass}
                        value={city.city_id}
                        onChange={(e) => {
                          const selected = citiesList.find(
                            (item) =>
                              item.id === e.target.value
                          );

                          updateCity(
                            index,
                            "city_id",
                            e.target.value
                          );

                          if (selected) {
                            updateCity(
                              index,
                              "city_name",
                              selected.city_name
                            );

                            updateCity(
                              index,
                              "state_name",
                              selected.state_name ||
                                "Andhra Pradesh"
                            );
                          }
                        }}
                      >
                        <option value="">
                          Choose a city
                        </option>

                        {citiesList.map((item) => (
                          <option
                            key={item.id}
                            value={item.id}
                          >
                            {item.city_name}, {item.state_name}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="New city name">
                      <input
                        className={inputClass}
                        value={city.city_name}
                        onChange={(e) => {
                          updateCity(
                            index,
                            "city_name",
                            e.target.value
                          );

                          updateCity(index, "city_id", "");
                        }}
                        placeholder="Enter city if not listed"
                      />
                    </Field>

                    <Field label="State">
                      <input
                        className={inputClass}
                        value={city.state_name}
                        onChange={(e) =>
                          updateCity(
                            index,
                            "state_name",
                            e.target.value
                          )
                        }
                      />
                    </Field>

                    <Field label="Planned days">
                      <input
                        type="number"
                        min="1"
                        className={inputClass}
                        value={city.planned_days}
                        onChange={(e) =>
                          updateCity(
                            index,
                            "planned_days",
                            e.target.value
                          )
                        }
                      />
                    </Field>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================================================== */}
        {/* STEP 3: EMPLOYEE ALLOCATION */}
        {/* ================================================== */}

        {step === 2 && (
          <div className={cardClass}>
            <SectionTitle
              title="Employee allocation"
              description="Allocate HRM employees to each campaign city."
            />

            {employees.length === 0 && (
              <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-700">
                No employees were returned by the HRM employees API.
                Check authentication and the employee endpoint.
              </div>
            )}

            <div className="space-y-5">
              {cities.map((city, cityIndex) => (
                <div
                  key={cityIndex}
                  className="rounded-xl border border-slate-200 p-4"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div>
                      <h3 className="font-semibold text-slate-900">
                        {city.city_name || "Unnamed city"}
                      </h3>

                      <p className="text-xs text-slate-500">
                        {city.employee_ids.length} employees selected
                      </p>
                    </div>

                    <span className="rounded-lg bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
                      {city.planned_days} days
                    </span>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {employees.map((employee) => {
                      const selected =
                        city.employee_ids.includes(employee.id);

                      return (
                        <label
                          key={employee.id}
                          className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${
                            selected
                              ? "border-blue-400 bg-blue-50"
                              : "border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() =>
                              toggleCityEmployee(
                                cityIndex,
                                employee.id
                              )
                            }
                            className="h-4 w-4 accent-blue-600"
                          />

                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-800">
                              {employee.full_name ||
                                employee.name}
                            </p>

                            <p className="truncate text-xs text-slate-500">
                              {employee.employee_code ||
                                employee.email ||
                                ""}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-5 rounded-xl bg-blue-50 p-4">
              <p className="text-sm font-semibold text-blue-800">
                {totalEmployees} unique employees allocated
              </p>

              <p className="mt-1 text-xs text-blue-600">
                An employee can be allocated to multiple campaign cities.
              </p>
            </div>
          </div>
        )}

        {/* ================================================== */}
        {/* STEP 4: TARGETS AND CATEGORIES */}
        {/* ================================================== */}

        {step === 3 && (
          <div className="space-y-5">

            {/* CATEGORY CREATION */}

            <div className={cardClass}>
              <SectionTitle
                title="Target categories"
                description="Create a category or use an existing category."
              />

              <div className="grid gap-3 md:grid-cols-3">
                <Field label="New category name">
                  <input
                    className={inputClass}
                    value={newCategoryName}
                    onChange={(e) =>
                      setNewCategoryName(e.target.value)
                    }
                    placeholder="Schools"
                  />
                </Field>

                <Field label="Description">
                  <input
                    className={inputClass}
                    value={newCategoryDescription}
                    onChange={(e) =>
                      setNewCategoryDescription(e.target.value)
                    }
                    placeholder="Educational institutions"
                  />
                </Field>

                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={
                      loading || !newCategoryName.trim()
                    }
                    onClick={async () => {
                      setError("");
                      setSuccess("");

                      try {
                        const category = await createCategory();

                        setSuccess(
                          `Category ${category.category_name} created.`
                        );
                      } catch (err) {
                        setError(err.message);
                      }
                    }}
                    className="w-full rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                  >
                    + Create category
                  </button>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                {categories.map((category) => (
                  <span
                    key={category.id}
                    className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700"
                  >
                    {category.category_name}
                  </span>
                ))}
              </div>
            </div>

            {/* TARGET CREATION */}

            <div className={cardClass}>
              <SectionTitle
                title="Marketing targets"
                description="Add new targets or select existing master targets."
                action={
                  <AddButton onClick={addTarget}>
                    Add target
                  </AddButton>
                }
              />

              <div className="space-y-4">
                {targets.map((target, index) => (
                  <div
                    key={index}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                  >
                    <div className="mb-4 flex items-center justify-between">
                      <h3 className="font-semibold text-slate-800">
                        Target {index + 1}
                      </h3>

                      {targets.length > 1 && (
                        <RemoveButton
                          onClick={() => removeTarget(index)}
                        />
                      )}
                    </div>

                    <label className="mb-4 flex items-center gap-2 text-sm text-slate-600">
                      <input
                        type="checkbox"
                        checked={target.existing}
                        onChange={(e) => {
                          updateTarget(
                            index,
                            "existing",
                            e.target.checked
                          );

                          updateTarget(index, "target_id", "");
                          updateTarget(index, "city_index", "");
                        }}
                        className="accent-blue-600"
                      />

                      Use an existing target
                    </label>

                    {target.existing ? (
                      <Field label="Existing target">
                        <select
                          className={inputClass}
                          value={target.target_id}
                          onChange={(e) =>
                            updateTarget(
                              index,
                              "target_id",
                              e.target.value
                            )
                          }
                        >
                          <option value="">
                            Select target
                          </option>

                          {existingTargets.map((item) => (
                            <option
                              key={item.id}
                              value={item.id}
                            >
                              {item.target_name}
                            </option>
                          ))}
                        </select>
                      </Field>
                    ) : (
                      <div className="grid gap-4 md:grid-cols-2">
                        <Field label="Target name">
                          <input
                            className={inputClass}
                            value={target.target_name}
                            onChange={(e) =>
                              updateTarget(
                                index,
                                "target_name",
                                e.target.value
                              )
                            }
                            placeholder="ABC Public School"
                          />
                        </Field>

                        <Field label="Category">
                          <select
                            className={inputClass}
                            value={target.category_id}
                            onChange={(e) =>
                              updateTarget(
                                index,
                                "category_id",
                                e.target.value
                              )
                            }
                          >
                            <option value="">
                              Select category
                            </option>

                            {categories.map((category) => (
                              <option
                                key={category.id}
                                value={category.id}
                              >
                                {category.category_name}
                              </option>
                            ))}
                          </select>
                        </Field>

                        <Field label="Campaign city">
                          <select
                            className={inputClass}
                            value={target.city_index}
                            onChange={(e) =>
                              updateTarget(
                                index,
                                "city_index",
                                e.target.value
                              )
                            }
                          >
                            <option value="">
                              Select city
                            </option>

                            {cities.map((city, cityIndex) => (
                              <option
                                key={cityIndex}
                                value={String(cityIndex)}
                              >
                                {city.city_name ||
                                  `City ${cityIndex + 1}`}
                              </option>
                            ))}
                          </select>
                        </Field>

                        <Field label="Address">
                          <input
                            className={inputClass}
                            value={target.address}
                            onChange={(e) =>
                              updateTarget(
                                index,
                                "address",
                                e.target.value
                              )
                            }
                            placeholder="Target address"
                          />
                        </Field>

                        <Field label="Latitude">
                          <input
                            type="number"
                            step="any"
                            className={inputClass}
                            value={target.latitude}
                            onChange={(e) =>
                              updateTarget(
                                index,
                                "latitude",
                                e.target.value
                              )
                            }
                            placeholder="14.1500"
                          />
                        </Field>

                        <Field label="Longitude">
                          <input
                            type="number"
                            step="any"
                            className={inputClass}
                            value={target.longitude}
                            onChange={(e) =>
                              updateTarget(
                                index,
                                "longitude",
                                e.target.value
                              )
                            }
                            placeholder="79.8500"
                          />
                        </Field>

                        <Field label="Allowed GPS radius (meters)">
                          <input
                            type="number"
                            min="1"
                            className={inputClass}
                            value={target.allowed_radius}
                            onChange={(e) =>
                              updateTarget(
                                index,
                                "allowed_radius",
                                e.target.value
                              )
                            }
                          />
                        </Field>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ================================================== */}
        {/* STEP 5: ASSIGNMENTS */}
        {/* ================================================== */}

        {step === 4 && (
          <div className={cardClass}>
            <SectionTitle
              title="Individual target assignments"
              description="Assign targets to employees with dates and time slots."
              action={
                <AddButton onClick={addAssignment}>
                  Add assignment
                </AddButton>
              }
            />

            <div className="space-y-4">
              {assignments.map((assignment, index) => (
                <div
                  key={index}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-4"
                >
                  <div className="mb-4 flex items-center justify-between">
                    <h3 className="font-semibold text-slate-800">
                      Assignment {index + 1}
                    </h3>

                    {assignments.length > 1 && (
                      <RemoveButton
                        onClick={() =>
                          removeAssignment(index)
                        }
                      />
                    )}
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    <Field label="Target">
                      <select
                        className={inputClass}
                        value={assignment.target_index}
                        onChange={(e) =>
                          updateAssignment(
                            index,
                            "target_index",
                            e.target.value
                          )
                        }
                      >
                        <option value="">
                          Select target
                        </option>

                        {targets.map((target, targetIndex) => (
                          <option
                            key={targetIndex}
                            value={String(targetIndex)}
                          >
                            {targetName(target)}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Employee">
                      <select
                        className={inputClass}
                        value={assignment.employee_id}
                        onChange={(e) =>
                          updateAssignment(
                            index,
                            "employee_id",
                            e.target.value
                          )
                        }
                      >
                        <option value="">
                          Select employee
                        </option>

                        {employees
                          .filter((employee) =>
                            cities.some((city) =>
                              city.employee_ids.includes(
                                employee.id
                              )
                            )
                          )
                          .map((employee) => (
                            <option
                              key={employee.id}
                              value={employee.id}
                            >
                              {employee.full_name ||
                                employee.name}
                            </option>
                          ))}
                      </select>
                    </Field>

                    <Field label="Scheduled date">
                      <input
                        type="date"
                        min={campaign.start_date}
                        max={campaign.end_date}
                        className={inputClass}
                        value={assignment.scheduled_date}
                        onChange={(e) =>
                          updateAssignment(
                            index,
                            "scheduled_date",
                            e.target.value
                          )
                        }
                      />
                    </Field>

                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Start time">
                        <input
                          type="time"
                          className={inputClass}
                          value={assignment.planned_start_time}
                          onChange={(e) =>
                            updateAssignment(
                              index,
                              "planned_start_time",
                              e.target.value
                            )
                          }
                        />
                      </Field>

                      <Field label="End time">
                        <input
                          type="time"
                          className={inputClass}
                          value={assignment.planned_end_time}
                          onChange={(e) =>
                            updateAssignment(
                              index,
                              "planned_end_time",
                              e.target.value
                            )
                          }
                        />
                      </Field>
                    </div>

                    <Field
                      label="Instructions"
                      className="md:col-span-2"
                    >
                      <textarea
                        rows={2}
                        className={inputClass}
                        value={assignment.instructions}
                        onChange={(e) =>
                          updateAssignment(
                            index,
                            "instructions",
                            e.target.value
                          )
                        }
                        placeholder="Explain what the employee should do..."
                      />
                    </Field>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ================================================== */}
        {/* STEP 6: REVIEW */}
        {/* ================================================== */}

        {step === 5 && (
          <div className="space-y-5">
            <div className={cardClass}>
              <SectionTitle
                title="Campaign review"
                description="Review the complete campaign configuration."
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl bg-slate-50 p-4">
                  <p className="text-xs text-slate-500">
                    Campaign
                  </p>

                  <p className="mt-1 font-semibold text-slate-900">
                    {campaign.name}
                  </p>

                  <p className="mt-1 text-xs text-slate-500">
                    {campaign.product_name}
                  </p>
                </div>

                <div className="rounded-xl bg-slate-50 p-4">
                  <p className="text-xs text-slate-500">
                    Campaign period
                  </p>

                  <p className="mt-1 font-semibold text-slate-900">
                    {campaign.start_date} to {campaign.end_date}
                  </p>

                  <p className="mt-1 text-xs text-slate-500">
                    {campaign.status}
                  </p>
                </div>

                <div className="rounded-xl bg-blue-50 p-4">
                  <p className="text-xs text-blue-600">
                    Cities
                  </p>

                  <p className="mt-1 text-2xl font-bold text-blue-800">
                    {cities.length}
                  </p>
                </div>

                <div className="rounded-xl bg-blue-50 p-4">
                  <p className="text-xs text-blue-600">
                    Employees
                  </p>

                  <p className="mt-1 text-2xl font-bold text-blue-800">
                    {totalEmployees}
                  </p>
                </div>

                <div className="rounded-xl bg-emerald-50 p-4">
                  <p className="text-xs text-emerald-600">
                    Targets
                  </p>

                  <p className="mt-1 text-2xl font-bold text-emerald-800">
                    {targets.length}
                  </p>
                </div>

                <div className="rounded-xl bg-emerald-50 p-4">
                  <p className="text-xs text-emerald-600">
                    Assignments
                  </p>

                  <p className="mt-1 text-2xl font-bold text-emerald-800">
                    {assignments.length}
                  </p>
                </div>
              </div>
            </div>

            {/* CITY ALLOCATIONS */}

            <div className={cardClass}>
              <h3 className="mb-4 font-bold text-slate-900">
                City allocations
              </h3>

              {cities.map((city, index) => (
                <div
                  key={index}
                  className="mb-3 rounded-xl border border-slate-100 p-3"
                >
                  <p className="font-semibold text-slate-800">
                    {city.city_name}
                  </p>

                  <p className="mt-1 text-xs text-slate-500">
                    {city.employee_ids
                      .map(employeeName)
                      .join(", ")}
                  </p>
                </div>
              ))}
            </div>

            {/* ASSIGNMENT SUMMARY */}

            <div className={cardClass}>
              <h3 className="mb-4 font-bold text-slate-900">
                Assignment summary
              </h3>

              {assignments.map((assignment, index) => {
                const target =
                  targets[
                    Number(assignment.target_index)
                  ];

                return (
                  <div
                    key={index}
                    className="mb-3 flex flex-wrap justify-between gap-3 rounded-xl border border-slate-100 p-3"
                  >
                    <div>
                      <p className="font-semibold text-slate-800">
                        {targetName(target)}
                      </p>

                      <p className="mt-1 text-xs text-slate-500">
                        {employeeName(assignment.employee_id)}
                      </p>
                    </div>

                    <div className="text-right text-xs text-slate-500">
                      <p>{assignment.scheduled_date}</p>

                      <p>
                        {assignment.planned_start_time} –{" "}
                        {assignment.planned_end_time}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {completedCampaignId && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <p className="font-semibold text-emerald-800">
                  Campaign created successfully!
                </p>

                <p className="mt-1 break-all text-xs text-emerald-700">
                  Campaign ID: {completedCampaignId}
                </p>
              </div>
            )}
          </div>
        )}

        {/* ================================================== */}
        {/* FOOTER NAVIGATION */}
        {/* ================================================== */}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setError("");
              setSuccess("");
              setStep((prev) => Math.max(prev - 1, 0));
            }}
            disabled={step === 0 || loading}
            className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            Previous
          </button>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={loadInitialData}
              disabled={loading}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              Refresh data
            </button>

            {step < 5 ? (
              <PrimaryButton onClick={nextStep}>
                Continue →
              </PrimaryButton>
            ) : (
              <PrimaryButton
                onClick={submitCampaign}
                disabled={
                  loading || !!completedCampaignId
                }
              >
                {loading
                  ? "Creating campaign..."
                  : completedCampaignId
                  ? "Campaign created"
                  : "Create complete campaign"}
              </PrimaryButton>
            )}
          </div>
        </div>

        <p className="mt-5 text-center text-xs text-slate-400">
          SMarketing · Campaign Management · Stackenzo Private Limited
        </p>
      </div>
    </div>
  );
}
