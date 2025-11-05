// NEW: API Endpoint URL from GAS Deployment
const API_URL = "https://script.google.com/macros/s/AKfycbw6t-F9kiZ3x-JhkWh-0_dJl4IJHsl3fvfzetrhWPvffD5JEzsXjX8fCTv0vPylewgv9A/exec";

// State Management
let currentUser = null;
let isSuperAdmin = false;
// Initialize empty arrays, data will be loaded from API
let organizations = [];
let tasks = [];
let completedTasks = [];
let removedTasks = [];
let currentTaskType = 'Critical';
// Keep rate limit log local for performance
let taskCompletionLog = JSON.parse(localStorage.getItem('taskCompletionLog')) || [];
let performanceChart = null;


// =======================================================
// NEW: API HELPER FUNCTIONS (CORE)
// =======================================================

// Global fetch utility function
async function fetchData(action, data = {}) {
    const payload = { action, ...data };
    try {
        const response = await fetch(API_URL, {
            method: 'POST',
            mode: 'cors',
            headers: {
                'Content-Type': 'text/plain;charset=utf-8', // GAS requires this for POST body
            },
            body: JSON.stringify(payload)
        });

        const result = await response.json();
        if (result.status === 200) {
            return result.data;
        } else {
            console.error(`API Error for action ${action}:`, result.data.error);
            Swal.fire({
                icon: 'error',
                title: 'Server Error',
                text: result.data.error,
                confirmButtonColor: '#dc143c'
            });
            return null;
        }
    } catch (error) {
        console.error(`Network Error for action ${action}:`, error);
        Swal.fire({
            icon: 'error',
            title: 'Network Error',
            text: 'Could not connect to the database. Check your internet connection.',
            confirmButtonColor: '#dc143c'
        });
        return null;
    }
}

// Function to load all data from the API and update state
async function loadAllData() {
    const data = await fetchData('GET_ALL_DATA');
    if (data) {
        organizations = data.organizations;
        // Ensure plannedDate is a string for consistent comparisons
        tasks = data.tasks.map(t => {
            return { ...t, plannedDate: new Date(t.plannedDate).toISOString().split('T')[0] };
        });
        completedTasks = data.completedTasks;
        removedTasks = data.removedTasks;
        return true;
    }
    return false;
}

// Date formatting function
function formatDate(dateString) {
    const date = new Date(dateString);
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    return `${day}-${month}-${year}`;
}

// Format datetime for display
function formatDateTime(dateTimeString) {
    const date = new Date(dateTimeString);
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${day}-${month}-${year} ${hours}:${minutes}`;
}

// Calculate time remaining for yearly tasks
function calculateTimeRemaining(deadlineDateTime) {
    const now = new Date();
    const deadline = new Date(deadlineDateTime);
    const diff = deadline - now;

    if (diff <= 0) return "Deadline passed";

    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));

    return `${days}d ${hours}h ${minutes}m`;
}

// Get current week Sunday
function getWeekEnd(date) {
    const current = new Date(date);
    const dayOfWeek = current.getDay();
    const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    const sunday = new Date(current);
    sunday.setDate(current.getDate() + daysUntilSunday);
    return sunday;
}

// Check if task should be displayed based on frequency
function shouldDisplayTask(task) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const plannedDate = new Date(task.plannedDate);
    plannedDate.setHours(0, 0, 0, 0);

    if (task.frequency === 'D') {
        return plannedDate.getTime() === today.getTime();
    } else if (task.frequency === 'W') {
        const weekEnd = getWeekEnd(today);
        return plannedDate >= today && plannedDate <= weekEnd;
    }
    return true;
}

// Rate limiting for non-admin users
function checkRateLimit(userId) {
    const now = Date.now();
    const fiveMinutesAgo = now - (5 * 60 * 1000);

    const recentCompletions = taskCompletionLog.filter(log =>
        log.userId === userId && log.timestamp > fiveMinutesAgo
    );

    return recentCompletions.length < 3;
}

function logTaskCompletion(userId) {
    taskCompletionLog.push({
        userId: userId,
        timestamp: Date.now()
    });

    const fiveMinutesAgo = Date.now() - (5 * 60 * 1000);
    taskCompletionLog = taskCompletionLog.filter(log => log.timestamp > fiveMinutesAgo);

    localStorage.setItem('taskCompletionLog', JSON.stringify(taskCompletionLog));
}

// Get all users from all organizations
function getAllUsers() {
    const users = [];
    organizations.forEach(org => {
        org.owners.forEach(owner => {
            users.push({ ...owner, orgId: org.id, orgName: org.name, role: 'owner' });
        });
        org.staff.forEach(staff => {
            users.push({ ...staff, orgId: org.id, orgName: org.name, role: 'staff' });
        });
    });
    return users;
}

// Get user by userId
function getUserByUserId(userId) {
    const users = getAllUsers();
    return users.find(u => u.userId === userId);
}

// Utility function for generating dropdown HTML
function createDropdown(id, currentValue, options) {
    let html = `<select id="${id}" class="task-edit-input">`;
    options.forEach(option => {
        const selected = (option.value === currentValue) ? 'selected' : '';
        html += `<option value="${option.value}" ${selected}>${option.text}</option>`;
    });
    html += `</select>`;
    return html;
}

// Utility function to generate frequency options HTML for the edit modal
function generateFrequencyOptionsHtml(task) {
    const freq = task.frequency;
    // Planned Date or start date of task
    const datePart = task.plannedDate ? task.plannedDate.substring(0, 10) : new Date().toISOString().substring(0, 10);
    // Deadline date/time for yearly tasks
    const dateTimePart = task.deadlineDateTime ? task.deadlineDateTime.substring(0, 16) : new Date().toISOString().substring(0, 16);
    // Upto Date for recurring tasks (if we track it, or default to a reasonable far date)
    const uptoDatePart = task.uptoDate ? new Date(task.uptoDate).toISOString().substring(0, 10) : new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().substring(0, 10);

    // Day of Month options
    const monthDates = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${task.freqData?.monthDate === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('');

    // Day of Week options
    const weekDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const weekDayOptions = weekDays.map((day, index) => `<option value="${index}" ${task.freqData?.weekDay === index ? 'selected' : ''}>${day}</option>`).join('');

    return `
        <div id="editFreqContainer">
            <!-- D & Q & W & M: Upto Date -->
            <div id="editUptoDateGroup" class="form-group" style="${(freq === 'Y') ? 'display:none;' : 'display:block;'}">
                <label for="editUptoDate">Up to Which Date <span class="required">*</span></label>
                <input type="date" id="editUptoDate" class="swal2-input" value="${uptoDatePart}">
            </div>

            <!-- D, Q, Y: Start/Task Date -->
            <div id="editFreqDateGroup" class="form-group" style="${(freq === 'D' || freq === 'Q' || freq === 'Y') ? 'display:block;' : 'display:none;'}">
                <label for="editFreqDate" id="editFreqDateLabel">${freq === 'Y' ? 'Task Date' : 'Start Date'} <span class="required">*</span></label>
                <input type="date" id="editFreqDate" class="swal2-input" value="${datePart}">
            </div>
            
            <!-- Y: Deadline Time -->
            <div id="editUptoDateTimeInputGroup" class="form-group" style="${(freq === 'Y') ? 'display:block;' : 'display:none;'}">
                <label for="editUptoDateTime">Deadline (Date & Time) <span class="required">*</span></label>
                <input type="datetime-local" id="editUptoDateTime" class="swal2-input" value="${dateTimePart}">
            </div>

            <!-- W: Day of Week -->
            <div id="editFreqWeekDayGroup" class="form-group" style="${(freq === 'W') ? 'display:block;' : 'display:none;'}">
                <label for="editFreqWeekDay">Select Day of Week <span class="required">*</span></label>
                <select id="editFreqWeekDay" class="swal2-select"><option value="">Select Day</option>${weekDayOptions}</select>
            </div>

            <!-- M: Date of Month -->
            <div id="editFreqMonthDateGroup" class="form-group" style="${(freq === 'M') ? 'display:block;' : 'display:none;'}">
                <label for="editFreqMonthDate">Select Date of Month <span class="required">*</span></label>
                <select id="editFreqMonthDate" class="swal2-select"><option value="">Select Date</option>${monthDates}</select>
            </div>
        </div>
    `;
}

// Function to handle showing/hiding fields dynamically inside the SweetAlert
function updateEditModalFields(newFreq) {
    // Hide all frequency-specific groups
    ['editUptoDateGroup', 'editFreqDateGroup', 'editUptoDateTimeInputGroup', 'editFreqWeekDayGroup', 'editFreqMonthDateGroup'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });

    // Show relevant groups and set required status
    const reqFields = [];

    if (newFreq === 'D' || newFreq === 'Q') {
        reqFields.push('editFreqDateGroup', 'editUptoDateGroup');
        document.getElementById('editFreqDateLabel').textContent = 'Start Date *';
    } else if (newFreq === 'W') {
        reqFields.push('editFreqWeekDayGroup', 'editUptoDateGroup');
    } else if (newFreq === 'M') {
        reqFields.push('editFreqMonthDateGroup', 'editUptoDateGroup');
    } else if (newFreq === 'Y') {
        reqFields.push('editFreqDateGroup', 'editUptoDateTimeInputGroup');
        document.getElementById('editFreqDateLabel').textContent = 'Task Date *';
    }

    reqFields.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'block';
    });
}


// Initialize
document.addEventListener('DOMContentLoaded', function () {
    initializeApp();
});

async function initializeApp() { // ADD async
    // Event Listeners
    document.getElementById('loginForm').addEventListener('submit', handleLogin);
    document.getElementById('logoutBtn').addEventListener('click', handleLogout);
    document.getElementById('hamburgerBtn').addEventListener('click', toggleSidebar);
    document.getElementById('sidebarOverlay').addEventListener('click', closeSidebar);
    document.querySelector('.close-sidebar').addEventListener('click', closeSidebar);

    // User Management
    document.getElementById('addOrganizationBtn').addEventListener('click', openAddOrganizationModal);
    // NOTE: handleAddOrganization is already async/updated
    document.getElementById('addOrganizationForm').addEventListener('submit', handleAddOrganization);
    document.getElementById('addOwnerBtn').addEventListener('click', addOwnerField);
    document.getElementById('addStaffBtn').addEventListener('click', addStaffField);
    // NOTE: handleEditUser is already async/updated
    document.getElementById('editUserForm').addEventListener('submit', handleEditUser);

    // Task Management
    document.getElementById('assignTaskBtn').addEventListener('click', openAssignTaskModal);
    // NOTE: handleAssignTask is already async/updated
    document.getElementById('assignTaskForm').addEventListener('submit', handleAssignTask);
    document.getElementById('proofUploadForm').addEventListener('submit', handleProofUpload);

    // Dependent Dropdown & Conditional Fields for Single Task
    document.getElementById('taskOrg').addEventListener('change', updateEmployeeDropdown);
    document.getElementById('taskFreq').addEventListener('change', handleFrequencyChange);

    // New Tab and Bulk Listeners
    document.getElementById('singleTaskTab').addEventListener('click', () => switchTaskTab('single'));
    document.getElementById('bulkTaskTab').addEventListener('click', () => switchTaskTab('bulk'));
    document.getElementById('bulkTaskOrg').addEventListener('change', updateBulkEmployeeDropdown);
    document.getElementById('addTaskRowBtn').addEventListener('click', addTaskRow);
    // NOTE: handleBulkAssignTask is already async/updated
    document.getElementById('bulkAssignTaskForm').addEventListener('submit', handleBulkAssignTask);
    document.getElementById('bulkExcelUpload').addEventListener('change', handleExcelUpload);

    // Super Admin Bulk Remove Listener
    document.getElementById('removeSelectedTasksBtn').addEventListener('click', removeSelectedTasks);

    document.getElementById('proofPhoto').addEventListener('change', previewProof);
    document.getElementById('applyFiltersBtn').addEventListener('click', applyCompletedFilters);
    document.getElementById('applyActiveFiltersBtn').addEventListener('click', applyActiveFilters);
    document.getElementById('applyPendingFiltersBtn').addEventListener('click', applyPendingFilters);
    document.getElementById('generateReportBtn').addEventListener('click', generatePerformanceReport);

    // Task Print
    document.getElementById('downloadTasksBtn').addEventListener('click', downloadTasks);
    document.getElementById('applyPrintFiltersBtn').addEventListener('click', applyPrintFilters);
    document.getElementById('printFilterOrg').addEventListener('change', updatePrintEmployeeDropdown);

    // Admin filter: Employee dropdown should update when organization changes
    document.getElementById('activeFilterOrg').addEventListener('change', updateActiveEmployeeFilter);
    document.getElementById('completedFilterOrg').addEventListener('change', updateCompletedEmployeeFilter);
    document.getElementById('pendingFilterOrg').addEventListener('change', updatePendingEmployeeFilter);

    // Sidebar Navigation
    document.querySelectorAll('.sidebar-item').forEach(btn => {
        btn.addEventListener('click', function () {
            switchSection(this.dataset.section);
            closeSidebar();
        });
    });

    // Tabs
    document.querySelectorAll('.tab-btn').forEach(tab => {
        tab.addEventListener('click', function () {
            document.querySelectorAll('.tab-btn').forEach(t => t.classList.remove('active'));
            this.classList.add('active');
            currentTaskType = this.dataset.type;
            renderTasks();
        });
    });

    // Modal close buttons
    document.querySelectorAll('.close').forEach(closeBtn => {
        closeBtn.addEventListener('click', function () {
            this.closest('.modal').classList.remove('active');
        });
    });

    window.addEventListener('click', function (event) {
        if (event.target.classList.contains('modal')) {
            event.target.classList.remove('active');
        }
    });
}
function toggleSidebar() {
    document.getElementById('sidebar').classList.toggle('active');
    document.getElementById('sidebarOverlay').classList.toggle('active');
}

function closeSidebar() {
    document.getElementById('sidebar').classList.remove('active');
    document.getElementById('sidebarOverlay').classList.remove('active');
}

async function handleLogin(e) {
    e.preventDefault();
    const userId = document.getElementById('loginUserId').value.trim();
    const password = document.getElementById('loginPassword').value;
    const errorMsg = document.getElementById('loginError');
    errorMsg.textContent = 'Authenticating...';

    // Call the API to authenticate
    const loginResult = await fetchData('LOGIN', { userId, password });

    if (loginResult && loginResult.user) {
        // Successful login
        currentUser = loginResult.user;
        isSuperAdmin = currentUser.role === 'superadmin';
        errorMsg.textContent = 'Loading data...';

        // Load all database data after successful login
        const dataLoaded = await loadAllData();
        if (dataLoaded) {
            errorMsg.textContent = '';
            showDashboard();
        } else {
            errorMsg.textContent = 'Login successful, but failed to load data.';
        }
        return;
    }

    errorMsg.textContent = 'Invalid User ID or Password';
}

function handleLogout() {
    currentUser = null;
    isSuperAdmin = false;
    document.getElementById('loginPage').classList.add('active');
    document.getElementById('dashboardPage').classList.remove('active');
    document.getElementById('loginForm').reset();
    closeSidebar();
}

function showDashboard() {
    document.getElementById('loginPage').classList.remove('active');
    document.getElementById('dashboardPage').classList.add('active');
    document.getElementById('currentUserName').textContent = currentUser.name;

    // Show/hide UI elements based on role
    if (isSuperAdmin) {
        document.getElementById('userManagementNav').style.display = 'block';
        document.getElementById('activeOrgFilterGroup').style.display = 'block';
        document.getElementById('completedOrgFilterGroup').style.display = 'block';
        document.getElementById('pendingOrgFilterGroup').style.display = 'block';
        document.getElementById('perfOrgFilterGroup').style.display = 'block';
        document.getElementById('printOrgFilterGroup').style.display = 'block';

        document.getElementById('activeEmployeeFilterGroup').style.display = 'block';
        document.getElementById('completedEmployeeFilterGroup').style.display = 'block';
        document.getElementById('pendingEmployeeFilterGroup').style.display = 'block';
        document.getElementById('printEmployeeFilterGroup').style.display = 'block';

        document.getElementById('adminBulkActions').style.display = 'block'; // Show bulk actions container
    } else {
        document.getElementById('adminBulkActions').style.display = 'none'; // Hide bulk actions container
        document.getElementById('userManagementNav').style.display = 'none';

        // Owner/Staff specific filter visibility
        if (currentUser.role === 'owner') {
            // Show Org filter, pre-filled and disabled by populateOrgDropdowns
            document.getElementById('activeOrgFilterGroup').style.display = 'block';
            document.getElementById('completedOrgFilterGroup').style.display = 'block';
            document.getElementById('pendingOrgFilterGroup').style.display = 'block';
            document.getElementById('perfOrgFilterGroup').style.display = 'block';
            document.getElementById('printOrgFilterGroup').style.display = 'block';

            // Show Employee filter
            document.getElementById('activeEmployeeFilterGroup').style.display = 'block';
            document.getElementById('completedEmployeeFilterGroup').style.display = 'block';
            document.getElementById('pendingEmployeeFilterGroup').style.display = 'block';
            document.getElementById('printEmployeeFilterGroup').style.display = 'block';
        } else { // Staff
            document.getElementById('activeOrgFilterGroup').style.display = 'none';
            document.getElementById('completedOrgFilterGroup').style.display = 'none';
            document.getElementById('pendingOrgFilterGroup').style.display = 'none';
            document.getElementById('perfOrgFilterGroup').style.display = 'none';
            document.getElementById('printOrgFilterGroup').style.display = 'none';

            document.getElementById('activeEmployeeFilterGroup').style.display = 'none';
            document.getElementById('completedEmployeeFilterGroup').style.display = 'none';
            document.getElementById('pendingEmployeeFilterGroup').style.display = 'none';
            document.getElementById('printEmployeeFilterGroup').style.display = 'none';
        }
    }

    populateOrgDropdowns();
    populatePrintDropdowns();

    // Manually trigger employee filter updates after populating orgs for all filter sections (Fix for owner disabled dropdown)
    updateActiveEmployeeFilter();
    updateCompletedEmployeeFilter();
    updatePendingEmployeeFilter();
    updatePrintEmployeeDropdown();

    // Default to CHECKLIST view on successful login
    switchSection('checklist');
}
function populateOrgDropdowns() {
    const filterSelects = [
        'activeFilterOrg',
        'completedFilterOrg',
        'pendingFilterOrg',
        'perfFilterOrg',
        'printFilterOrg'
    ];
    const taskAssignSelects = [
        'taskOrg',
        'bulkTaskOrg'
    ];
    const allSelects = filterSelects.concat(taskAssignSelects);

    allSelects.forEach(id => {
        const select = document.getElementById(id);
        if (!select) return;

        select.innerHTML = '';
        select.disabled = false; // Reset disabled state

        // Handle Admin Filters
        if (filterSelects.includes(id) && isSuperAdmin) {
            select.innerHTML = '<option value="">All Organizations</option>';
            organizations.forEach(org => {
                select.options.add(new Option(org.name, org.id));
            });
        }

        // Handle Owner/Staff Filters (and Task Assignment)
        else if (!isSuperAdmin) {
            const currentOrg = organizations.find(o => o.id === currentUser.orgId);
            if (currentOrg) {
                // For all non-Admin uses (filters and task assignment), pre-select and disable
                const option = new Option(currentOrg.name, currentOrg.id, true, true);
                select.options.add(option);
                select.disabled = true;
            }
        }

        // Handle Admin Task Assignment (needs all orgs for selection)
        else if (taskAssignSelects.includes(id) && isSuperAdmin) {
            select.innerHTML = '<option value="">Select Organization</option>';
            organizations.forEach(org => {
                select.options.add(new Option(org.name, org.id));
            });
        }
    });
}

function populatePrintDropdowns() {
    const orgSelect = document.getElementById('printFilterOrg');
    const empSelect = document.getElementById('printFilterEmployee');

    if (isSuperAdmin) {
        orgSelect.innerHTML = '<option value="">All Organizations</option>';
        organizations.forEach(org => {
            const option = document.createElement('option');
            option.value = org.id;
            option.textContent = org.name;
            orgSelect.appendChild(option);
        });
        empSelect.innerHTML = '<option value="">All Employees</option>';
    } else if (currentUser.role === 'owner') {
        empSelect.innerHTML = '<option value="">All Employees</option>';
        const users = getAllUsers().filter(u => u.orgName === currentUser.orgName);
        users.forEach(user => {
            const option = document.createElement('option');
            option.value = user.userId;
            option.textContent = user.name;
            empSelect.appendChild(option);
        });
    }
}

// Update employee filter for Active Tasks when org changes (Admin only)
function updateActiveEmployeeFilter() {
    // Allow Super Admin AND Owner to run this logic
    if (!isSuperAdmin && currentUser.role !== 'owner') return;

    // Determine the organization ID based on role
    const orgId = currentUser.role === 'owner' ? currentUser.orgId : document.getElementById('activeFilterOrg').value;

    const employeeSelect = document.getElementById('activeFilterEmployee');

    employeeSelect.innerHTML = '<option value="">All Employees</option>';

    // Correctly get users based on determined Org ID (or all users if none selected)
    const users = orgId ? getAllUsers().filter(u => u.orgId == orgId) : getAllUsers();

    users.forEach(user => {
        const option = document.createElement('option');
        option.value = user.userId;
        option.textContent = user.name;
        employeeSelect.appendChild(option);
    });
}
// Update employee filter for Completed Tasks when org changes (Admin only)
function updateCompletedEmployeeFilter() {
    // Allow Super Admin AND Owner to run this logic
    if (!isSuperAdmin && currentUser.role !== 'owner') return;

    // Determine the organization ID based on role
    const orgId = currentUser.role === 'owner' ? currentUser.orgId : document.getElementById('completedFilterOrg').value;

    const employeeSelect = document.getElementById('filterEmployee');

    employeeSelect.innerHTML = '<option value="">All Employees</option>';

    // Correctly get users based on determined Org ID (or all users if none selected)
    const users = orgId ? getAllUsers().filter(u => u.orgId == orgId) : getAllUsers();

    users.forEach(user => {
        const option = document.createElement('option');
        option.value = user.userId;
        option.textContent = user.name;
        employeeSelect.appendChild(option);
    });
}

// NEW: Update employee filter for Pending Tasks when org changes
function updatePendingEmployeeFilter() {
    // Allow Super Admin AND Owner to run this logic
    if (!isSuperAdmin && currentUser.role !== 'owner') return;

    // Determine the organization ID based on role
    const orgId = currentUser.role === 'owner' ? currentUser.orgId : document.getElementById('pendingFilterOrg').value;

    const employeeSelect = document.getElementById('pendingFilterEmployee');

    employeeSelect.innerHTML = '<option value="">All Employees</option>';

    // Correctly get users based on determined Org ID (or all users if none selected)
    const users = orgId ? getAllUsers().filter(u => u.orgId == orgId) : getAllUsers();

    users.forEach(user => {
        const option = document.createElement('option');
        option.value = user.userId;
        option.textContent = user.name;
        employeeSelect.appendChild(option);
    });
}
// Update print employee dropdown when org changes
// Update print employee dropdown when org changes
function updatePrintEmployeeDropdown() {
    // Allow Super Admin AND Owner to run this logic
    if (!isSuperAdmin && currentUser.role !== 'owner') return;

    // Determine the organization ID based on role
    const orgId = currentUser.role === 'owner' ? currentUser.orgId : document.getElementById('printFilterOrg').value;

    const employeeSelect = document.getElementById('printFilterEmployee');

    employeeSelect.innerHTML = '<option value="">All Employees</option>';

    if (orgId) {
        const users = getAllUsers().filter(u => u.orgId == orgId);
        users.forEach(user => {
            const option = document.createElement('option');
            option.value = user.userId;
            option.textContent = user.name;
            employeeSelect.appendChild(option);
        });
    } else {
        const users = getAllUsers();
        users.forEach(user => {
            const option = document.createElement('option');
            option.value = user.userId;
            option.textContent = user.name;
            employeeSelect.appendChild(option);
        });
    }
}

function switchSection(section) {
    document.querySelectorAll('.sidebar-item').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.section').forEach(sec => sec.classList.remove('active'));

    // Select the correct sidebar item and section based on the data-section attribute
    const sidebarItem = document.querySelector(`.sidebar-item[data-section="${section}"]`);
    if (sidebarItem) {
        sidebarItem.classList.add('active');
    }

    const sectionElement = document.getElementById(section + 'Section');
    if (sectionElement) {
        sectionElement.classList.add('active');
    }


    if (section === 'checklist') {
        renderTasks();
    } else if (section === 'completed') {
        renderCompletedTasks();
    } else if (section === 'pending') {
        renderPendingTasks(); // NEW
    } else if (section === 'performance') {
        document.getElementById('performanceTable').innerHTML = '<div class="no-tasks">Select date range and click Generate Report</div>';
        document.getElementById('performanceChartContainer').style.display = 'none';
    } else if (section === 'usermanagement') {
        renderOrganizations();
    } else if (section === 'taskprint') {
        renderPrintTasks(); // Initialize view
    }
}

// User Management Functions
function openAddOrganizationModal() {
    document.getElementById('addOrganizationModal').classList.add('active');
    document.getElementById('addOrganizationForm').reset();

    // Reset to single owner and staff
    document.getElementById('ownersContainer').innerHTML = `
    <div class="user-entry-inline">
        <input type="text" class="ownerName" placeholder="Owner Name *" required>
        <input type="text" class="ownerUserId" placeholder="User ID *" required>
        <input type="password" class="ownerPassword" placeholder="Password *" required>
    </div>
`;

    document.getElementById('staffContainer').innerHTML = `
    <div class="user-entry-inline">
        <input type="text" class="staffName" placeholder="Staff Name *" required>
        <input type="text" class="staffUserId" placeholder="User ID *" required>
        <input type="password" class="staffPassword" placeholder="Password *" required>
    </div>
`;
}

function addOwnerField() {
    const container = document.getElementById('ownersContainer');
    const currentOwners = container.querySelectorAll('.user-entry-inline').length;

    if (currentOwners >= 3) {
        Swal.fire({
            icon: 'warning',
            title: 'Maximum Owners',
            text: 'You can add maximum 3 owners',
            confirmButtonColor: '#dc143c'
        });
        return;
    }

    const ownerDiv = document.createElement('div');
    ownerDiv.className = 'user-entry-inline';
    ownerDiv.innerHTML = `
        <input type="text" class="ownerName" placeholder="Owner Name *" required>
        <input type="text" class="ownerUserId" placeholder="User ID *" required>
        <input type="password" class="ownerPassword" placeholder="Password *" required>
        <button type="button" class="btn btn-danger remove-owner" title="Remove Owner">🗑️</button>
    `;

    ownerDiv.querySelector('.remove-owner').addEventListener('click', function () {
        ownerDiv.remove();
    });

    container.appendChild(ownerDiv);
}

function addStaffField() {
    const container = document.getElementById('staffContainer');

    const staffDiv = document.createElement('div');
    staffDiv.className = 'user-entry-inline';
    staffDiv.innerHTML = `
        <input type="text" class="staffName" placeholder="Staff Name *" required>
        <input type="text" class="staffUserId" placeholder="User ID *" required>
        <input type="password" class="staffPassword" placeholder="Password *" required>
        <button type="button" class="btn btn-danger remove-staff" title="Remove Staff">🗑️</button>
    `;

    staffDiv.querySelector('.remove-staff').addEventListener('click', function () {
        staffDiv.remove();
    });

    container.appendChild(staffDiv);
}

async function handleAddOrganization(e) {
    e.preventDefault();

    const orgName = document.getElementById('orgName').value.trim();

    // Collect owners
    const owners = [];
    const ownerEntries = document.querySelectorAll('#ownersContainer .user-entry-inline');
    const allUserIds = getAllUsers().map(u => u.userId);

    try {
        ownerEntries.forEach(entry => {
            const name = entry.querySelector('.ownerName').value.trim();
            const userId = entry.querySelector('.ownerUserId').value.trim();
            const password = entry.querySelector('.ownerPassword').value;

            if (allUserIds.includes(userId)) {
                Swal.fire({
                    icon: 'error',
                    title: 'Duplicate User ID',
                    text: `User ID "${userId}" already exists!`,
                    confirmButtonColor: '#dc143c'
                });
                throw new Error('Duplicate User ID');
            }

            owners.push({ name, userId, password });
            allUserIds.push(userId);
        });

        // Collect staff
        const staff = [];
        const staffEntries = document.querySelectorAll('#staffContainer .user-entry-inline');

        staffEntries.forEach(entry => {
            const name = entry.querySelector('.staffName').value.trim();
            const userId = entry.querySelector('.staffUserId').value.trim();
            const password = entry.querySelector('.staffPassword').value;

            if (allUserIds.includes(userId)) {
                Swal.fire({
                    icon: 'error',
                    title: 'Duplicate User ID',
                    text: `User ID "${userId}" already exists!`,
                    confirmButtonColor: '#dc143c'
                });
                throw new Error('Duplicate User ID');
            }

            staff.push({ name, userId, password });
            allUserIds.push(userId);
        });

        const newOrg = {
            id: Date.now() + Math.random(),
            name: orgName,
            owners: owners,
            staff: staff
        };

        // **********************************************
        // API CALL: Add Organization and reload all data
        // **********************************************
        const result = await fetchData('ADD_ORGANIZATION', { org: newOrg });

        if (result && result.success) {
            await loadAllData(); // Reload all data into local arrays

            document.getElementById('addOrganizationModal').classList.remove('active');
            renderOrganizations();
            populateOrgDropdowns();
            populatePrintDropdowns();

            Swal.fire({
                icon: 'success',
                title: 'Success!',
                text: 'Organization added successfully!',
                confirmButtonColor: '#dc143c'
            });
        }
    } catch (error) {
        console.error('Error adding organization:', error);
    }
}
function renderOrganizations() {
    const container = document.getElementById('organizationsTable');

    if (organizations.length === 0) {
        container.innerHTML = '<div class="no-tasks">No organizations found. Click "Add Organization" to create one.</div>';
        return;
    }

    let html = '';

    organizations.forEach(org => {
        html += `
            <div class="org-container">
                <div class="org-header">
                    <h4>${org.name}</h4>
                    <div>
                        <button class="btn btn-secondary" onclick="addUserToOrg('${org.id}')" style="margin-right: 10px;">Add</button>
                        <button class="btn btn-danger" onclick="removeOrganization('${org.id}')">Remove Organization</button>
                    </div>
                </div>
                <div class="org-content">
                    <table>
                        <thead>
                            <tr>
                                <th>Role</th>
                                <th>Name</th>
                                <th>User ID</th>
                                <th>Password</th>
                                <th>Actions</th>
                            </tr>
                        </thead>
                        <tbody>
        `;

        org.owners.forEach(owner => {
            html += `
                <tr>
                    <td><strong>Owner</strong></td>
                    <td>${owner.name}</td>
                    <td>${owner.userId}</td>
                    <td>${owner.password}</td>
                    <td>
                        <button class="btn btn-icon btn-secondary" onclick='editUser(${JSON.stringify(owner)}, "${org.id}", "owner")' title="Edit">✏️</button>
                        <button class="btn btn-icon btn-danger" onclick='removeUser("${owner.userId}", "${org.id}", "owner")' title="Remove">🗑️</button>
                    </td>
                </tr>
            `;
        });

        org.staff.forEach(staff => {
            html += `
                <tr>
                    <td>Staff</td>
                    <td>${staff.name}</td>
                    <td>${staff.userId}</td>
                    <td>${staff.password}</td>
                    <td>
                        <button class="btn btn-icon btn-secondary" onclick='editUser(${JSON.stringify(staff)}, "${org.id}", "staff")' title="Edit">✏️</button>
                        <button class="btn btn-icon btn-danger" onclick='removeUser("${staff.userId}", "${org.id}", "staff")' title="Remove">🗑️</button>
                    </td>
                </tr>
            `;
        });

        html += `
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    });

    container.innerHTML = html;
}

function editUser(user, orgId, role) {
    document.getElementById('editUserId').value = user.userId;
    document.getElementById('editOrgId').value = orgId;
    document.getElementById('editUserName').value = user.name;
    document.getElementById('editUserIdDisplay').value = user.userId;
    document.getElementById('editUserPasswordDisplay').value = user.password;
    document.getElementById('editUserModal').classList.add('active');
}

async function handleEditUser(e) {
    e.preventDefault();

    const userId = document.getElementById('editUserId').value;
    const orgId = document.getElementById('editOrgId').value;
    const newName = document.getElementById('editUserName').value.trim();

    if (!newName) return;

    const result = await fetchData('UPDATE_USER_NAME', {
        userId: userId,
        orgId: orgId,
        newName: newName
    });

    if (result && result.success) {
        await loadAllData();
        document.getElementById('editUserModal').classList.remove('active');
        renderOrganizations();

        Swal.fire({
            icon: 'success',
            title: 'Updated!',
            text: 'User name updated successfully',
            confirmButtonColor: '#dc143c',
            timer: 2000
        });
    }
}
function removeUser(userId, orgId, role) {
    Swal.fire({
        title: 'Are you sure?',
        text: "This will remove the user and all their related tasks!",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#dc143c',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'Yes, remove!'
    }).then(async (result) => { // ADD async HERE
        if (result.isConfirmed) {
            const apiResult = await fetchData('REMOVE_USER', {
                userId: userId,
                orgId: orgId,
                role: role
            });

            if (apiResult && apiResult.success) {
                await loadAllData();
                renderOrganizations();

                Swal.fire({
                    icon: 'success',
                    title: 'Removed!',
                    text: 'User and related tasks have been removed.',
                    confirmButtonColor: '#dc143c',
                    timer: 2000
                });
            }
        }
    });
}
function removeOrganization(orgId) {
    Swal.fire({
        title: 'Are you sure?',
        text: "This will remove the entire organization, all users, and all tasks!",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#dc143c',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'Yes, remove it!'
    }).then(async (result) => { // ADD async HERE
        if (result.isConfirmed) {
            const apiResult = await fetchData('REMOVE_ORGANIZATION', { orgId: orgId });

            if (apiResult && apiResult.success) {
                await loadAllData();
                renderOrganizations();
                populateOrgDropdowns();

                Swal.fire({
                    icon: 'success',
                    title: 'Removed!',
                    text: 'Organization has been removed.',
                    confirmButtonColor: '#dc143c',
                    timer: 2000
                });
            }
        }
    });
}
function updateEmployeeDropdown() {
    const orgId = document.getElementById('taskOrg').value;
    const personSelect = document.getElementById('personName');

    personSelect.innerHTML = '<option value="">Select Employee</option>';

    if (orgId) {
        // Filter users by organization
        let users = getAllUsers().filter(u => u.orgId == orgId);

        // Staff Restriction: Staff can only assign to other Staff, not Owners
        if (currentUser.role === 'staff' && !isSuperAdmin) {
            users = users.filter(u => u.role === 'staff');
        }

        users.forEach(user => {
            const option = document.createElement('option');
            option.value = user.userId;
            option.textContent = user.name;
            personSelect.appendChild(option);
        });
    }
}

// NEW: Staff Frequency Restriction in Assign Task Modal
// NEW: Staff Frequency Restriction in Assign Task Modal
function handleFrequencyChange() {
    const freqSelect = document.getElementById('taskFreq');
    // Store the currently selected value before we potentially overwrite options
    const previousFreq = freqSelect.value;

    const employeeId = document.getElementById('personName').value;
    // Determine the role of the *assigned employee*
    const assignedUser = getUserByUserId(employeeId);
    let assignedUserRole = assignedUser ? assignedUser.role : currentUser.role;

    // A. Populate the frequency dropdown based on role
    // Super Admins override all restrictions. Owners can assign all frequencies.
    if (isSuperAdmin || currentUser.role === 'owner') {
        freqSelect.innerHTML = `
            <option value="">Select Frequency</option>
            <option value="D">Daily</option>
            <option value="W">Weekly</option>
            <option value="M">Monthly</option>
            <option value="Q">Quarterly</option>
            <option value="Y">Yearly</option>
        `;
        // Restore previous selection for Admin/Owner if available
        if (previousFreq) {
            freqSelect.value = previousFreq;
        }
    }
    // If the person assigning is a Staff member, they can only assign Yearly
    else if (currentUser.role === 'staff') {
        // Staff restriction applies, force Yearly and disable selection of others
        freqSelect.innerHTML = `<option value="Y" selected>Yearly</option>`;
        freqSelect.value = 'Y';
    }

    // --- End of frequency list population ---

    const freq = freqSelect.value;
    const allFreqFields = document.querySelectorAll('#assignTaskForm .freq-field');

    // 1. Hide all fields and remove 'required' attributes
    allFreqFields.forEach(field => {
        field.style.display = 'none';
        field.querySelectorAll('input, select').forEach(input => input.removeAttribute('required'));
    });

    // Get the specific field groups
    const dateGroup = document.getElementById('freqDateGroup');
    const monthDateGroup = document.getElementById('freqMonthDateGroup');
    const weekDayGroup = document.getElementById('freqWeekDayGroup');
    const dateLabel = document.getElementById('freqDateLabel');
    const uptoDateGroup = document.getElementById('uptoDateGroup');
    const uptoDateTimeGroup = document.getElementById('uptoDateTimeInputGroup');

    // 2. Show relevant fields and set 'required' attributes
    if (freq === 'D') {
        dateGroup.style.display = 'block';
        dateLabel.textContent = 'Start Date *';
        document.getElementById('freqDate').setAttribute('required', 'true');
        uptoDateGroup.style.display = 'block';
        document.getElementById('uptoDate').setAttribute('required', 'true');
    } else if (freq === 'W') {
        weekDayGroup.style.display = 'block';
        document.getElementById('freqWeekDay').setAttribute('required', 'true');
        uptoDateGroup.style.display = 'block';
        document.getElementById('uptoDate').setAttribute('required', 'true');
    } else if (freq === 'M') {
        monthDateGroup.style.display = 'block';
        document.getElementById('freqMonthDate').setAttribute('required', 'true');
        uptoDateGroup.style.display = 'block';
        document.getElementById('uptoDate').setAttribute('required', 'true');
    } else if (freq === 'Q') {
        dateGroup.style.display = 'block';
        dateLabel.textContent = 'Start Date *';
        document.getElementById('freqDate').setAttribute('required', 'true');
        uptoDateGroup.style.display = 'block';
        document.getElementById('uptoDate').setAttribute('required', 'true');
    } else if (freq === 'Y') {
        dateGroup.style.display = 'block';
        dateLabel.textContent = 'Task Date *';
        document.getElementById('freqDate').setAttribute('required', 'true');
        uptoDateTimeGroup.style.display = 'block';
        document.getElementById('uptoDateTime').setAttribute('required', 'true');
    }
}
function openAssignTaskModal() {
    document.getElementById('assignTaskModal').classList.add('active');
    document.getElementById('assignTaskForm').reset();
    document.getElementById('bulkAssignTaskForm').reset(); // Reset bulk form

    // Find the organization object for the current user
    const currentOrg = organizations.find(o => o.id === currentUser.orgId);
    const orgName = currentOrg ? currentOrg.name : "Select Organization";

    // Set organization if not super admin
    if (!isSuperAdmin) {
        // Single Task Form setup
        const taskOrgSelect = document.getElementById('taskOrg');
        taskOrgSelect.innerHTML = `<option value="${currentUser.orgId}" selected>${orgName}</option>`;
        taskOrgSelect.disabled = true;

        // Bulk Task Form setup
        const bulkTaskOrgSelect = document.getElementById('bulkTaskOrg');
        bulkTaskOrgSelect.innerHTML = `<option value="${currentUser.orgId}" selected>${orgName}</option>`;
        bulkTaskOrgSelect.disabled = true;
    } else {
        // Super Admin gets the full list (populated earlier in showDashboard)
        document.getElementById('taskOrg').disabled = false;
        document.getElementById('bulkTaskOrg').disabled = false;
    }

    // Force employee dropdown updates using the now-set orgId
    updateEmployeeDropdown();
    updateBulkEmployeeDropdown();

    // Apply frequency restriction based on role immediately after setting up ORG.
    handleFrequencyChange();

    // Default to Single Task tab when opening the modal
    switchTaskTab('single');
}

async function handleAssignTask(e) { // ADD async HERE
    e.preventDefault();

    const orgId = document.getElementById('taskOrg').value;
    const personUserId = document.getElementById('personName').value;
    const org = organizations.find(o => o.id == orgId);
    const person = getAllUsers().find(u => u.userId === personUserId);

    if (!org || !person) return;

    const taskFreq = document.getElementById('taskFreq').value;
    let uptoDate;

    // For yearly frequency, use datetime
    if (taskFreq === 'Y') {
        uptoDate = new Date(document.getElementById('uptoDateTime').value);
    } else {
        uptoDate = new Date(document.getElementById('uptoDate').value);
    }

    const taskName = document.getElementById('taskName').value;
    const taskType = document.getElementById('taskType').value;
    const proofRequired = document.getElementById('proofRequired').value;

    let startDate;
    let freqData = { frequency: taskFreq };

    if (taskFreq === 'D' || taskFreq === 'Y' || taskFreq === 'Q') {
        startDate = new Date(document.getElementById('freqDate').value);
        freqData.startDate = startDate.toISOString();
    } else if (taskFreq === 'M') {
        freqData.monthDate = parseInt(document.getElementById('freqMonthDate').value);
        startDate = new Date();
    } else if (taskFreq === 'W') {
        freqData.weekDay = parseInt(document.getElementById('freqWeekDay').value);
        startDate = new Date();
    }

    const generatedTasks = generateTasks({
        orgName: org.name,
        personName: person.name,
        personUserId: person.userId,
        taskFreq,
        startDate,
        uptoDate,
        taskName,
        taskType,
        proofRequired,
        freqData,
        assignedBy: currentUser.name,
        assignedByUserId: currentUser.userId
    });

    // API Call
    const result = await fetchData('ASSIGN_TASK', { tasks: generatedTasks });

    if (result && result.success) {
        await loadAllData();

        document.getElementById('assignTaskModal').classList.remove('active');
        renderTasks();

        Swal.fire({
            icon: 'success',
            title: 'Success!',
            text: 'Task(s) assigned successfully!',
            confirmButtonColor: '#dc143c'
        });
    }
}
function generateTasks(data) {
    const generatedTasks = [];
    const { orgName, personName, personUserId, taskFreq, startDate, uptoDate, taskName, taskType, proofRequired, freqData, assignedBy, assignedByUserId } = data;

    // Helper to check if a task should be excluded (Sunday = 0)
    const isSunday = (date) => new Date(date).getDay() === 0;

    if (taskFreq === 'Y') {
        // Yearly tasks are single instances
        generatedTasks.push({
            id: Date.now() + Math.random(),
            orgName,
            personName,
            personUserId,
            taskName,
            plannedDate: new Date(freqData.startDate).toISOString().split('T')[0],
            deadlineDateTime: uptoDate.toISOString(), // Store full datetime for yearly tasks
            type: taskType,
            proofRequired,
            assignedBy,
            assignedByUserId,
            frequency: taskFreq,
            status: 'pending'
        });
    } else if (taskFreq === 'D') {
        let currentDate = new Date(freqData.startDate);
        while (currentDate <= uptoDate) {
            // Check for Sunday exclusion
            if (!isSunday(currentDate)) {
                generatedTasks.push({
                    id: Date.now() + Math.random(),
                    orgName,
                    personName,
                    personUserId,
                    taskName,
                    plannedDate: new Date(currentDate).toISOString().split('T')[0],
                    type: taskType,
                    proofRequired,
                    assignedBy,
                    assignedByUserId,
                    frequency: taskFreq,
                    status: 'pending'
                });
            }
            currentDate.setDate(currentDate.getDate() + 1);
        }
    } else if (taskFreq === 'W') {
        let currentDate = new Date();

        // Find the next occurrence of the specified day of the week
        let initialSet = false;
        while (currentDate.getDay() !== freqData.weekDay) {
            currentDate.setDate(currentDate.getDate() + 1);
        }

        while (currentDate <= uptoDate) {
            // Weekly tasks: exclude if the designated day is Sunday.
            if (!isSunday(currentDate)) {
                generatedTasks.push({
                    id: Date.now() + Math.random(),
                    orgName,
                    personName,
                    personUserId,
                    taskName,
                    plannedDate: new Date(currentDate).toISOString().split('T')[0],
                    type: taskType,
                    proofRequired,
                    assignedBy,
                    assignedByUserId,
                    frequency: taskFreq,
                    status: 'pending'
                });
            }
            currentDate.setDate(currentDate.getDate() + 7);
        }
    } else if (taskFreq === 'M') {
        let currentDate = new Date();
        currentDate.setDate(freqData.monthDate);

        while (currentDate <= uptoDate) {
            // Check for Sunday exclusion
            if (!isSunday(currentDate)) {
                generatedTasks.push({
                    id: Date.now() + Math.random(),
                    orgName,
                    personName,
                    personUserId,
                    taskName,
                    plannedDate: new Date(currentDate).toISOString().split('T')[0],
                    type: taskType,
                    proofRequired,
                    assignedBy,
                    assignedByUserId,
                    frequency: taskFreq,
                    status: 'pending'
                });
            }
            currentDate.setMonth(currentDate.getMonth() + 1);
        }
    } else if (taskFreq === 'Q') {
        let currentDate = new Date(freqData.startDate);

        while (currentDate <= uptoDate) {
            // Check for Sunday exclusion
            if (!isSunday(currentDate)) {
                generatedTasks.push({
                    id: Date.now() + Math.random(),
                    orgName,
                    personName,
                    personUserId,
                    taskName,
                    plannedDate: new Date(currentDate).toISOString().split('T')[0],
                    type: taskType,
                    proofRequired,
                    assignedBy,
                    assignedByUserId,
                    frequency: taskFreq,
                    status: 'pending'
                });
            }
            currentDate.setMonth(currentDate.getMonth() + 3);
        }
    }

    return generatedTasks;
}
// Function to handle the bulk selection visibility
function updateBulkRemoveButtonVisibility() {
    const selectedCount = document.querySelectorAll('.task-checkbox:checked').length;
    const button = document.getElementById('removeSelectedTasksBtn');
    if (button) {
        button.style.display = selectedCount > 0 ? 'inline-flex' : 'none';
    }
}

// Function to toggle all checkboxes
function toggleAllCheckboxes(checked) {
    document.querySelectorAll('.task-checkbox').forEach(cb => {
        cb.checked = checked;
    });
    updateBulkRemoveButtonVisibility();
}

function renderTasks(filtered = null) {
    const container = document.getElementById('tasksTable');
    const bulkActionsContainer = document.getElementById('adminBulkActions');

    let filteredTasks = filtered || tasks.filter(task => {
        return task.type === currentTaskType && shouldDisplayTask(task);
    });

    // Filter by user role
    if (!isSuperAdmin) {
        if (currentUser.role === 'owner' || currentUser.role === 'staff') {
            // Owner/Staff only sees tasks assigned directly to them in the default Checklist view
            filteredTasks = filteredTasks.filter(task => task.personUserId === currentUser.userId);
        }
    }

    // Show/Hide bulk actions container
    if (isSuperAdmin) {
        bulkActionsContainer.style.display = 'block';
    } else {
        bulkActionsContainer.style.display = 'none';
    }

    if (filteredTasks.length === 0) {
        container.innerHTML = '<div class="no-tasks">No tasks found</div>';
        document.getElementById('removeSelectedTasksBtn').style.display = 'none';
        return;
    }

    let html = '<table><thead><tr>';

    // Add Checkbox column header for Super Admin
    if (isSuperAdmin) {
        html += `<th><input type="checkbox" id="selectAllTasks" onchange="toggleAllCheckboxes(this.checked)"></th>`;
        html += '<th>Organization</th>';
    }

    html += `
        <th>Employee Name</th>`;

    // Status (Edit/Done) Column ONLY for Super Admin
    if (isSuperAdmin) {
        html += `<th>Status</th>`;
    }

    html += `<th class="task-name-col">Task Name</th>
        <th>Planned Date</th>
        <th>Frequency</th>`;

    // Assigned By Column ONLY for Super Admin
    if (isSuperAdmin) {
        html += '<th>Assigned By</th>';
    }

    html += `<th>Proof</th>
    </tr></thead><tbody>`;

    filteredTasks.forEach(task => {
        const taskId = task.id;
        const taskRowId = `task-row-${taskId}`;

        html += `<tr id="${taskRowId}">`;

        // Checkbox column for Super Admin
        if (isSuperAdmin) {
            html += `<td><input type="checkbox" class="task-checkbox" data-task-id="${taskId}" onchange="updateBulkRemoveButtonVisibility()"></td>`;
            html += `<td>${task.orgName}</td>`;
        }

        html += `<td data-field="personName">${task.personName}</td>`;

        // Status column/Actions (ONLY for Super Admin)
        if (isSuperAdmin) {
            html += `
                <td class="admin-actions-col" data-status-id="${taskId}">
                    <button class="btn btn-icon btn-secondary edit-btn" onclick="toggleEditMode('${taskId}')" title="Edit Task">✏️</button>
                    <button class="btn btn-icon btn-danger" onclick="removeTask('${taskId}')" title="Remove Task">🗑️</button>
                </td>`;
        }

        // Task Name column
        html += `<td data-field="taskName" data-value="${task.taskName}">${task.taskName}</td>`;

        // Planned Date column
        html += `<td data-field="plannedDate" data-value="${task.plannedDate}">${formatDate(task.plannedDate)}`;

        if (task.frequency === 'Y' && task.deadlineDateTime) {
            html += `<br><small style="color: #dc143c;">⏱️ ${calculateTimeRemaining(task.deadlineDateTime)}</small>`;
        }

        html += `</td>
            <td data-field="frequency" data-value="${task.frequency}">${task.frequency}</td>`;

        // Assigned By column - only for admin
        if (isSuperAdmin) {
            html += `<td>${task.assignedBy}</td>`;
        }

        // Proof/Mark Done column
        if (!isSuperAdmin) {
            html += `
                <td style="white-space: nowrap;">`;

            // Owner OR Staff can mark their tasks as done in the Checklist view
            if ((currentUser.role === 'staff' || currentUser.role === 'owner') && shouldDisplayTask(task)) {
                html += `<button class="btn btn-success" onclick="markDone('${taskId}')">Done</button>`;
            } else {
                html += `${task.proofRequired === 'Yes' ?
                    (task.proof ?
                        `<button class="btn btn-view" onclick="viewProof('${taskId}')">View Proof</button>` :
                        'Required') :
                    'Not Required'}`
            }
            html += `</td>`;
        } else {
            html += `
                <td data-field="proofRequired" data-value="${task.proofRequired}">
                    ${task.proofRequired === 'Yes' ?
                    (task.proof ?
                        `<button class="btn btn-view" onclick="viewProof('${taskId}')">View Proof</button>` :
                        'Required') :
                    'Not Required'}
                </td>`;
        }

        html += `</tr>`;
    });

    html += '</tbody></table>';
    container.innerHTML = html;

    // Final visibility check for the bulk remove icon after rendering the table
    if (isSuperAdmin) {
        updateBulkRemoveButtonVisibility();
    }
}
// --- Super Admin Edit/Save Logic ---

function toggleEditMode(taskId) {
    // Super Admin editing now uses a modal for complex frequency changes.
    showTaskEditModal(taskId);
}

function showTaskEditModal(taskId) {
    const task = tasks.find(t => t.id == taskId);
    if (!task) return;

    Swal.fire({
        title: `Edit Task: ${task.taskName}`,
        html: `
            <input type="hidden" id="editModalTaskId" value="${taskId}">
            <div class="single-task-grid" style="padding: 10px 0; gap: 10px;">
                <div class="form-group">
                    <label for="editTaskName">Task Name <span class="required">*</span></label>
                    <input type="text" id="editTaskName" class="swal2-input" style="margin: 0; width: 100%;" value="${task.taskName}">
                </div>
                <div class="form-group">
                    <label for="editTaskType">Type <span class="required">*</span></label>
                    <select id="editTaskType" class="swal2-select" style="margin: 0; width: 100%;">
                        <option value="Critical" ${task.type === 'Critical' ? 'selected' : ''}>Critical</option>
                        <option value="Important" ${task.type === 'Important' ? 'selected' : ''}>Important</option>
                        <option value="Non Important" ${task.type === 'Non Important' ? 'selected' : ''}>Not Important</option>
                    </select>
                </div>
                <div class="form-group">
                    <label for="editTaskFreq">Task Frequency <span class="required">*</span></label>
                    <select id="editTaskFreq" class="swal2-select" style="margin: 0; width: 100%;">
                        <option value="D" ${task.frequency === 'D' ? 'selected' : ''}>Daily</option>
                        <option value="W" ${task.frequency === 'W' ? 'selected' : ''}>Weekly</option>
                        <option value="M" ${task.frequency === 'M' ? 'selected' : ''}>Monthly</option>
                        <option value="Q" ${task.frequency === 'Q' ? 'selected' : ''}>Quarterly</option>
                        <option value="Y" ${task.frequency === 'Y' ? 'selected' : ''}>Yearly</option>
                    </select>
                </div>
                <div class="form-group">
                    <label for="editProofRequired">Proof Required</label>
                    <select id="editProofRequired" class="swal2-select" style="margin: 0; width: 100%;">
                        <option value="No" ${task.proofRequired === 'No' ? 'selected' : ''}>No</option>
                        <option value="Yes" ${task.proofRequired === 'Yes' ? 'selected' : ''}>Yes</option>
                    </select>
                </div>
            </div>
            ${generateFrequencyOptionsHtml(task)}
        `,
        focusConfirm: false,
        showCancelButton: true,
        confirmButtonText: 'Save Changes',
        confirmButtonColor: '#dc143c',
        width: '500px',
        didOpen: () => {
            // Attach event listener for dynamic field changes inside the modal
            document.getElementById('editTaskFreq').addEventListener('change', (e) => {
                updateEditModalFields(e.target.value);
            });
            // Ensure fields are initially validated based on selected frequency
            updateEditModalFields(task.frequency);
        },
        preConfirm: () => {
            const newFreq = document.getElementById('editTaskFreq').value;
            const updates = {
                taskId: taskId,
                taskName: document.getElementById('editTaskName').value.trim(),
                taskType: document.getElementById('editTaskType').value,
                proofRequired: document.getElementById('editProofRequired').value,
                frequency: newFreq,
                // Initialize dynamic fields
                freqData: { frequency: newFreq },
                plannedDate: null,
                uptoDate: null,
                deadlineDateTime: null
            };

            // Validation and Data Collection
            if (!updates.taskName) {
                Swal.showValidationMessage('Task Name is required.');
                return false;
            }

            if (newFreq === 'D' || newFreq === 'Q') {
                updates.plannedDate = document.getElementById('editFreqDate').value;
                updates.uptoDate = document.getElementById('editUptoDate').value;
                if (!updates.plannedDate || !updates.uptoDate) { Swal.showValidationMessage('Start Date and Up to Date are required.'); return false; }
                updates.freqData.startDate = new Date(updates.plannedDate).toISOString();
            } else if (newFreq === 'W') {
                updates.uptoDate = document.getElementById('editUptoDate').value;
                updates.freqData.weekDay = parseInt(document.getElementById('editFreqWeekDay').value);
                if (!updates.uptoDate || updates.freqData.weekDay === undefined || isNaN(updates.freqData.weekDay)) { Swal.showValidationMessage('Day of Week and Up to Date are required.'); return false; }
                updates.plannedDate = new Date().toISOString().substring(0, 10); // Placeholder start date
            } else if (newFreq === 'M') {
                updates.uptoDate = document.getElementById('editUptoDate').value;
                updates.freqData.monthDate = parseInt(document.getElementById('editFreqMonthDate').value);
                if (!updates.uptoDate || updates.freqData.monthDate === undefined || isNaN(updates.freqData.monthDate)) { Swal.showValidationMessage('Date of Month and Up to Date are required.'); return false; }
                updates.plannedDate = new Date().toISOString().substring(0, 10); // Placeholder start date
            } else if (newFreq === 'Y') {
                updates.plannedDate = document.getElementById('editFreqDate').value;
                updates.deadlineDateTime = document.getElementById('editUptoDateTime').value;
                if (!updates.plannedDate || !updates.deadlineDateTime) { Swal.showValidationMessage('Task Date and Deadline are required.'); return false; }
                updates.freqData.startDate = new Date(updates.plannedDate).toISOString();
            }

            return updates;
        }
    }).then((result) => {
        if (result.isConfirmed) {
            handleComplexTaskUpdate(result.value);
        }
    });
}

async function handleComplexTaskUpdate(updates) { // ADD async HERE
    const { taskId, frequency, plannedDate, uptoDate, deadlineDateTime, freqData, ...coreUpdates } = updates;
    const taskIndex = tasks.findIndex(t => t.id == taskId);
    if (taskIndex === -1) return;

    const originalTask = tasks[taskIndex];
    const originalTaskName = originalTask.taskName;
    const originalOrgName = originalTask.orgName;
    const originalPersonUserId = originalTask.personUserId;
    const originalPersonName = originalTask.personName;

    // --- 1. Prepare Data for Re-generation ---
    let newStartDate;
    let newUptoDate;

    if (frequency === 'Y') {
        newStartDate = new Date(plannedDate); // Task Date
        newUptoDate = new Date(deadlineDateTime); // Full Deadline
    } else {
        newStartDate = frequency === 'D' || frequency === 'Q' ? new Date(plannedDate) : new Date();
        newUptoDate = new Date(uptoDate);
    }

    // --- 2. Generate New Tasks ---
    const generatedTasks = generateTasks({
        orgName: originalOrgName,
        personName: originalPersonName,
        personUserId: originalPersonUserId,
        taskFreq: frequency,
        startDate: newStartDate,
        uptoDate: newUptoDate,
        taskName: coreUpdates.taskName,
        taskType: coreUpdates.taskType,
        proofRequired: coreUpdates.proofRequired,
        freqData: freqData,
        assignedBy: originalTask.assignedBy,
        assignedByUserId: originalTask.assignedByUserId
    });

    // --- 3. API Call: Removes old tasks, adds new tasks ---
    const apiResult = await fetchData('UPDATE_RECURRING_TASK', {
        taskId: taskId,
        originalTaskName: originalTaskName,
        originalPersonUserId: originalPersonUserId,
        generatedTasks: generatedTasks
    });

    if (apiResult && apiResult.success) {
        await loadAllData();
        renderTasks();

        Swal.fire({
            icon: 'success',
            title: 'Task Re-assigned!',
            text: `Task "${coreUpdates.taskName}" was updated and re-populated with ${apiResult.count} new instances (Frequency: ${frequency}).`,
            confirmButtonColor: '#dc143c'
        });
    }
}

// --- Super Admin Bulk Remove Logic ---

function toggleAllCheckboxes(checked) {
    document.querySelectorAll('.task-checkbox').forEach(cb => {
        cb.checked = checked;
    });
    updateBulkRemoveButtonVisibility();
}

function updateBulkRemoveButtonVisibility() {
    const selectedCount = document.querySelectorAll('.task-checkbox:checked').length;
    const button = document.getElementById('removeSelectedTasksBtn');
    if (button) {
        button.style.display = selectedCount > 0 ? 'inline-flex' : 'none';
    }
}

function removeSelectedTasks() {
    const selectedTaskIds = Array.from(document.querySelectorAll('.task-checkbox:checked'))
        .map(checkbox => checkbox.dataset.taskId);

    if (selectedTaskIds.length === 0) {
        Swal.fire({
            icon: 'warning',
            title: 'No Selection',
            text: 'Please select at least one task to remove.',
            confirmButtonColor: '#dc143c'
        });
        return;
    }

    Swal.fire({
        title: 'Confirm Bulk Removal',
        text: `Are you sure you want to permanently remove ${selectedTaskIds.length} selected tasks?`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#dc143c',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'Yes, remove them all!'
    }).then(async (result) => { // ADD async HERE
        if (result.isConfirmed) {
            // API Call
            const apiResult = await fetchData('REMOVE_TASKS_BY_ID', { taskIds: selectedTaskIds });

            if (apiResult && apiResult.success) {
                await loadAllData();
                renderTasks();

                Swal.fire({
                    icon: 'success',
                    title: 'Bulk Removed!',
                    text: `${apiResult.count} tasks have been removed.`,
                    confirmButtonColor: '#dc143c',
                    timer: 2000
                });
            }
        }
    });
}
function removeTask(taskId) {
    Swal.fire({
        title: 'Are you sure?',
        text: "This will remove ALL pending occurrences of this recurring task!",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#dc143c',
        cancelButtonColor: '#6c757d',
        confirmButtonText: 'Yes, remove it!'
    }).then(async (result) => { // ADD async HERE
        if (result.isConfirmed) {
            const taskToDelete = tasks.find(t => t.id == taskId);

            if (taskToDelete) {
                // API Call (removes all instances by name/user ID)
                const apiResult = await fetchData('REMOVE_RECURRING_TASK', {
                    taskName: taskToDelete.taskName,
                    personUserId: taskToDelete.personUserId
                });

                if (apiResult && apiResult.success) {
                    await loadAllData();
                    renderTasks();

                    Swal.fire({
                        icon: 'success',
                        title: 'Removed!',
                        text: `${apiResult.count} task instances have been removed.`,
                        confirmButtonColor: '#dc143c',
                        timer: 2000
                    });
                }
            }
        }
    });
}

function applyActiveFilters() {
    const orgFilter = isSuperAdmin ? document.getElementById('activeFilterOrg').value : (currentUser.role === 'owner' ? currentUser.orgId : '');
    const employeeFilter = (isSuperAdmin || currentUser.role === 'owner') ? document.getElementById('activeFilterEmployee').value : '';
    const dateFromFilter = document.getElementById('activeFilterDateFrom').value;
    const dateToFilter = document.getElementById('activeFilterDateTo').value;
    const typeFilter = document.getElementById('activeFilterType').value;
    const frequencyFilter = document.getElementById('activeFilterFrequency').value;

    let filtered = [...tasks].filter(task => shouldDisplayTask(task));

    if (!isSuperAdmin) {
        if (currentUser.role === 'owner') {
            filtered = filtered.filter(task => task.orgName === currentUser.orgName);
            // If the owner is looking at their own checklist, they shouldn't see tasks for others
            if (!employeeFilter || employeeFilter === currentUser.userId) {
                filtered = filtered.filter(task => task.personUserId === currentUser.userId);
            }
        } else {
            filtered = filtered.filter(task => task.personUserId === currentUser.userId);
        }
    }

    if (orgFilter && isSuperAdmin) {
        const org = organizations.find(o => o.id == orgFilter);
        if (org) {
            filtered = filtered.filter(task => task.orgName === org.name);
        }
    }

    if (employeeFilter) {
        filtered = filtered.filter(task => task.personUserId === employeeFilter);
    }

    if (dateFromFilter) {
        filtered = filtered.filter(task => task.plannedDate >= dateFromFilter);
    }

    if (dateToFilter) {
        filtered = filtered.filter(task => task.plannedDate <= dateToFilter);
    }

    if (typeFilter) {
        filtered = filtered.filter(task => task.type === typeFilter);
    }

    if (frequencyFilter) {
        filtered = filtered.filter(task => task.frequency === frequencyFilter);
    }

    renderTasks(filtered);
}

function markDone(taskId) {
    const task = tasks.find(t => t.id == taskId);

    if (!task) return;

    // Check rate limit for non-admin users
    if (!isSuperAdmin) {
        if (!checkRateLimit(currentUser.userId)) {
            Swal.fire({
                icon: 'error',
                title: 'Rate Limit Exceeded!',
                text: 'You can only complete 3 tasks within 5 minutes. Please wait.',
                confirmButtonColor: '#dc143c'
            });
            return;
        }
    }

    if (task.proofRequired === 'Yes' && !task.proof) {
        document.getElementById('proofTaskId').value = taskId;
        document.getElementById('proofUploadModal').classList.add('active');
        return;
    }

    completeTask(taskId);
}

async function completeTask(taskId) { // ADD async HERE
    const taskIndex = tasks.findIndex(t => t.id == taskId);

    if (taskIndex === -1) return;

    const task = tasks[taskIndex];
    const completedDateTime = new Date();
    task.completedDate = completedDateTime.toISOString().split('T')[0];
    task.completedTime = completedDateTime.toLocaleTimeString();

    // For yearly tasks, determine if completed on time or late
    if (task.frequency === 'Y' && task.deadlineDateTime) {
        const deadline = new Date(task.deadlineDateTime);
        task.completionStatus = completedDateTime <= deadline ? 'On Time' : 'Late';
    } else {
        // For other frequencies, compare with planned date
        const plannedDate = new Date(task.plannedDate);
        plannedDate.setHours(23, 59, 59, 999); // End of planned date
        task.completionStatus = completedDateTime <= plannedDate ? 'On Time' : 'Late';
    }

    // API Call
    const proofData = { proof: task.proof };
    const result = await fetchData('COMPLETE_TASK', { task: task, proofData: proofData });

    if (result && result.success) {
        // Note: The API handles the move to completed and deletion from active.
        // We only need to reload data for UI sync.
        await loadAllData();

        if (!isSuperAdmin) {
            logTaskCompletion(currentUser.userId);
        }

        renderTasks();

        Swal.fire({
            icon: 'success',
            title: 'Task Completed!',
            text: 'Task marked as done successfully.',
            confirmButtonColor: '#dc143c',
            timer: 2000
        });
    }
}

function previewProof(e) {
    const file = e.target.files[0];
    const preview = document.getElementById('proofPreview');

    if (file) {
        const reader = new FileReader();
        reader.onload = function (e) {
            preview.innerHTML = `<img src="${e.target.result}" alt="Proof Preview">`;
        };
        reader.readAsDataURL(file);
    }
}

function handleProofUpload(e) {
    e.preventDefault();

    const taskId = document.getElementById('proofTaskId').value;
    const fileInput = document.getElementById('proofPhoto');
    const file = fileInput.files[0];

    if (!file) {
        Swal.fire({
            icon: 'error',
            title: 'Error!',
            text: 'Please select a photo',
            confirmButtonColor: '#dc143c'
        });
        return;
    }

    const reader = new FileReader();
    reader.onload = function (e) {
        const task = tasks.find(t => t.id == taskId);
        if (task) {
            task.proof = e.target.result;
            completeTask(taskId);
            document.getElementById('proofUploadModal').classList.remove('active');
            document.getElementById('proofUploadForm').reset();
            document.getElementById('proofPreview').innerHTML = '';
        }
    };
    reader.readAsDataURL(file);
}

function viewProof(taskId) {
    const task = tasks.find(t => t.id == taskId) || completedTasks.find(t => t.id == taskId);

    if (task && task.proof) {
        const content = document.getElementById('viewProofContent');
        content.innerHTML = `
            <img src="${task.proof}" alt="Task Proof">
            <p style="margin-top: 20px;">
                <strong>Task:</strong> ${task.taskName}<br>
                <strong>Employee:</strong> ${task.personName}<br>
                <strong>Organization:</strong> ${task.orgName}
            </p>
        `;
        document.getElementById('viewProofModal').classList.add('active');
    }
}

// NEW: Render Pending Tasks (Same logic as completed, but uses 'tasks' array)
function renderPendingTasks(filtered = null) {
    const container = document.getElementById('pendingTasksTable');

    let tasksToShow = filtered || tasks;

    // Filter by organization for non-super admin
    if (!isSuperAdmin) {
        if (currentUser.role === 'owner') {
            tasksToShow = tasksToShow.filter(task => task.orgName === currentUser.orgName);
        } else {
            tasksToShow = tasksToShow.filter(task => task.personUserId === currentUser.userId);
        }
    }

    if (tasksToShow.length === 0) {
        container.innerHTML = '<div class="no-tasks">No pending tasks found</div>';
        return;
    }

    let html = `
        <table>
            <thead>
                <tr>`;

    if (isSuperAdmin) {
        html += '<th>Organization</th>';
    }

    html += `
                    <th>Employee Name</th>
                    <th>Task Name</th>
                    <th>Frequency</th>
                    <th>Planned Date</th>
                    <th>Type</th>`;

    // Assigned By column - only for admin
    if (isSuperAdmin) {
        html += '<th>Assigned By</th>';
    }

    html += `
                    <th>Proof</th>
                </tr>
            </thead>
            <tbody>
    `;

    tasksToShow.forEach(task => {
        html += '<tr>';

        if (isSuperAdmin) {
            html += `<td>${task.orgName}</td>`;
        }

        html += `
            <td>${task.personName}</td>
            <td>${task.taskName}</td>
            <td>${task.frequency}</td>
            <td>${formatDate(task.plannedDate)}</td>
            <td>${task.type}</td>`;

        // Assigned By data - only for admin
        if (isSuperAdmin) {
            html += `<td>${task.assignedBy}</td>`;
        }

        html += `
            <td>
                ${task.proofRequired === 'Yes' ? 'Required' : 'Not Required'}
            </td>
        </tr>`;
    });

    html += '</tbody></table>';
    container.innerHTML = html;
}

// NEW: Apply Filters for Pending Tasks
function applyPendingFilters() {
    const orgFilter = isSuperAdmin ? document.getElementById('pendingFilterOrg').value : (currentUser.role === 'owner' ? currentUser.orgId : '');
    const employeeFilter = (isSuperAdmin || currentUser.role === 'owner') ? document.getElementById('pendingFilterEmployee').value : '';
    const dateFromFilter = document.getElementById('pendingFilterDateFrom').value;
    const dateToFilter = document.getElementById('pendingFilterDateTo').value;
    const typeFilter = document.getElementById('pendingFilterType').value;
    const frequencyFilter = document.getElementById('pendingFilterFrequency').value;

    let filtered = [...tasks]; // Only work with the active tasks array

    if (!isSuperAdmin) {
        if (currentUser.role === 'owner') {
            filtered = filtered.filter(task => task.orgName === currentUser.orgName);
        } else {
            filtered = filtered.filter(task => task.personUserId === currentUser.userId);
        }
    }

    if (orgFilter && isSuperAdmin) {
        const org = organizations.find(o => o.id == orgFilter);
        if (org) {
            filtered = filtered.filter(task => task.orgName === org.name);
        }
    }

    if (employeeFilter) {
        filtered = filtered.filter(task => task.personUserId === employeeFilter);
    }

    if (dateFromFilter) {
        filtered = filtered.filter(task => task.plannedDate >= dateFromFilter);
    }

    if (dateToFilter) {
        filtered = filtered.filter(task => task.plannedDate <= dateToFilter);
    }

    if (typeFilter) {
        filtered = filtered.filter(task => task.type === typeFilter);
    }

    if (frequencyFilter) {
        filtered = filtered.filter(task => task.frequency === frequencyFilter);
    }

    renderPendingTasks(filtered);
}


function renderCompletedTasks(filtered = null) {
    const container = document.getElementById('completedTasksTable');

    let tasksToShow = filtered || completedTasks;

    if (!isSuperAdmin) {
        if (currentUser.role === 'owner') {
            tasksToShow = tasksToShow.filter(task => task.orgName === currentUser.orgName);
        } else {
            tasksToShow = tasksToShow.filter(task => task.personUserId === currentUser.userId);
        }
    }

    if (tasksToShow.length === 0) {
        container.innerHTML = '<div class="no-tasks">No completed tasks found</div>';
        return;
    }

    let html = `
        <table>
            <thead>
                <tr>`;

    if (isSuperAdmin) {
        html += '<th>Organization</th>';
    }

    html += `
                    <th>Employee Name</th>
                    <th>Task Name</th>
                    <th>Frequency</th>
                    <th>Planned Date</th>
                    <th>Completed Date</th>
                    <th>Status</th>`; // Status column remains only for Completed

    // Assigned By column - only for admin
    if (isSuperAdmin) {
        html += '<th>Assigned By</th>';
    }

    html += `
                    <th>Proof</th>
                    <th>Type</th>
                </tr>
            </thead>
            <tbody>
    `;

    tasksToShow.forEach(task => {
        html += '<tr>';

        if (isSuperAdmin) {
            html += `<td>${task.orgName}</td>`;
        }

        const statusColor = task.completionStatus === 'On Time' ? '#28a745' : '#dc143c';

        html += `
            <td>${task.personName}</td>
            <td>${task.taskName}</td>
            <td>${task.frequency}</td>
            <td>${formatDate(task.plannedDate)}</td>
            <td>${formatDate(task.completedDate)} ${task.completedTime}</td>
            <td style="color: ${statusColor}; font-weight: bold;">${task.completionStatus || 'N/A'}</td>`;

        // Assigned By data - only for admin
        if (isSuperAdmin) {
            html += `<td>${task.assignedBy}</td>`;
        }

        html += `
            <td>
                ${task.proof ?
                `<button class="btn btn-view" onclick="viewProof('${task.id}')">View Proof</button>` :
                'Not Required'}
            </td>
            <td>${task.type}</td>
        </tr>`;
    });

    html += '</tbody></table>';
    container.innerHTML = html;
}

function applyCompletedFilters() {
    const orgFilter = isSuperAdmin ? document.getElementById('completedFilterOrg').value : (currentUser.role === 'owner' ? currentUser.orgId : '');
    const employeeFilter = (isSuperAdmin || currentUser.role === 'owner') ? document.getElementById('filterEmployee').value : '';
    const dateFromFilter = document.getElementById('filterDateFrom').value;
    const dateToFilter = document.getElementById('filterDateTo').value;
    const typeFilter = document.getElementById('filterType').value;
    const frequencyFilter = document.getElementById('filterFrequency').value;

    let filtered = [...completedTasks];

    if (!isSuperAdmin) {
        if (currentUser.role === 'owner') {
            filtered = filtered.filter(task => task.orgName === currentUser.orgName);
        } else {
            filtered = filtered.filter(task => task.personUserId === currentUser.userId);
        }
    }

    if (orgFilter && isSuperAdmin) {
        const org = organizations.find(o => o.id == orgFilter);
        if (org) {
            filtered = filtered.filter(task => task.orgName === org.name);
        }
    }

    if (employeeFilter) {
        filtered = filtered.filter(task => task.personUserId === employeeFilter);
    }

    if (dateFromFilter) {
        filtered = filtered.filter(task => task.completedDate >= dateFromFilter);
    }

    if (dateToFilter) {
        filtered = filtered.filter(task => task.completedDate <= dateToFilter);
    }

    if (typeFilter) {
        filtered = filtered.filter(task => task.type === typeFilter);
    }

    if (frequencyFilter) {
        filtered = filtered.filter(task => task.frequency === frequencyFilter);
    }

    renderCompletedTasks(filtered);
}


// Task Print Functions: Modified to show data immediately
function renderPrintTasks() {
    const container = document.getElementById('printTasksTable');
    container.innerHTML = '<div class="no-tasks">Select filters and click Apply Filters to view the report.</div>';
    document.getElementById('downloadTasksBtn').style.display = 'none';
}

function applyPrintFilters() {
    const filteredTasks = filterPrintTasks();
    const container = document.getElementById('printTasksTable');
    const downloadBtn = document.getElementById('downloadTasksBtn');

    if (filteredTasks.length === 0) {
        container.innerHTML = '<div class="no-tasks">No tasks found for selected filters or criteria.</div>';
        downloadBtn.style.display = 'none';
        return;
    }

    // Prepare data for table display
    const dataToDisplay = filteredTasks.map(task => {
        const status = task.completedDate ?
            `${task.completionStatus} (${formatDate(task.completedDate)})` :
            'Pending';

        return {
            'Organization': task.orgName || 'N/A',
            'Employee Name': task.personName,
            'Task Name': task.taskName,
            'Frequency': task.frequency,
            'Planned Date': formatDate(task.plannedDate),
            'Completion Status': status,
            'Type': task.type,
            'Proof Required': task.proofRequired,
            'Assigned By': task.assignedBy,
        };
    });

    displayPrintTable(dataToDisplay, container);
    downloadBtn.style.display = 'inline-block'; // Show download button
}

// NEW: Function to display the table data in the Task Print tab
function displayPrintTable(data, container) {
    let html = `
        <table style="min-width: 800px;">
            <thead>
                <tr>`;

    const headersToShow = [];
    if (isSuperAdmin) headersToShow.push('Organization');
    // Removed 'Completion Status'
    headersToShow.push('Employee Name', 'Task Name', 'Frequency', 'Planned Date', 'Type', 'Proof Required');

    // Assigned By column is kept here for Print/Export consistency if admin/owner
    if (isSuperAdmin || currentUser.role === 'owner') {
        headersToShow.push('Assigned By');
    }

    headersToShow.forEach(header => {
        html += `<th>${header}</th>`;
    });

    html += `
                </tr>
            </thead>
            <tbody>
    `;

    data.forEach(task => {
        html += '<tr>';

        if (isSuperAdmin) {
            html += `<td>${task['Organization']}</td>`;
        }

        html += `
            <td>${task['Employee Name']}</td>
            <td>${task['Task Name']}</td>
            <td>${task['Frequency']}</td>
            <td>${task['Planned Date']}</td>
            <td>${task['Type']}</td>
            <td>${task['Proof Required']}</td>`;

        // Assigned By column - only for admin and owner
        if (isSuperAdmin || currentUser.role === 'owner') {
            html += `<td>${task['Assigned By']}</td>`;
        }

        html += `</tr>`;
    });

    html += '</tbody></table>';
    container.innerHTML = html;
}

function filterPrintTasks() {
    // 1. Start ONLY with pending (active) tasks
    let filtered = [...tasks];

    // Set to track unique combinations of (Task Name + User ID) for recurring tasks
    const recurringTaskSummarySet = new Set();
    const finalFilteredList = [];

    // 2. Apply Role-Based Filters
    if (!isSuperAdmin) {
        if (currentUser.role === 'owner') {
            filtered = filtered.filter(task => task.orgName === currentUser.orgName);
        } else {
            // Staff users should only see their own tasks
            filtered = filtered.filter(task => task.personUserId === currentUser.userId);
        }
    }

    // 3. Apply Admin/Owner Filters from UI
    // Note: We use the actual filter value only for Super Admin since Owner value is static/disabled.
    const orgFilterId = isSuperAdmin ? document.getElementById('printFilterOrg').value : currentUser.orgId;

    if (orgFilterId && isSuperAdmin) {
        const org = organizations.find(o => o.id == orgFilterId);
        if (org) {
            filtered = filtered.filter(task => task.orgName === org.name);
        }
    }

    if (isSuperAdmin || currentUser.role === 'owner') {
        const employeeFilter = document.getElementById('printFilterEmployee').value;
        if (employeeFilter) {
            filtered = filtered.filter(task => task.personUserId === employeeFilter);
        }
    }

    // 4. Apply Frequency Filter
    const frequencyFilter = document.getElementById('printFilterFrequency').value;
    if (frequencyFilter) {
        filtered = filtered.filter(task => task.frequency === frequencyFilter);
    }

    // --- 5. Enforce Single Entry for Recurring Tasks ---

    // Sort by Task Name and User ID to ensure consistent grouping
    filtered.sort((a, b) => {
        if (a.personUserId < b.personUserId) return -1;
        if (a.personUserId > b.personUserId) return 1;
        if (a.taskName < b.taskName) return -1;
        if (a.taskName > b.taskName) return 1;
        return 0;
    });

    filtered.forEach(task => {
        const isRecurring = ['D', 'W', 'M', 'Q'].includes(task.frequency);
        const uniqueKey = `${task.personUserId}_${task.taskName}`;

        if (isRecurring) {
            // If it's a recurring task, only keep the *first* instance found.
            if (!recurringTaskSummarySet.has(uniqueKey)) {
                // To display clearer data for the summary row, we adjust Planned Date
                // to show the earliest possible date if possible (though task date is generally correct).
                // Here, we ensure the first found instance is kept.
                finalFilteredList.push(task);
                recurringTaskSummarySet.add(uniqueKey);
            }
            // Otherwise, skip this instance.
        } else {
            // Yearly (Y) tasks are considered distinct assignments (unique instance per row in 'tasks' array)
            finalFilteredList.push(task);
        }
    });

    return finalFilteredList;
}

function downloadTasks() {
    const filteredTasks = filterPrintTasks();
    const container = document.getElementById('printTasksTable');

    if (filteredTasks.length === 0) {
        container.innerHTML = '<div class="no-tasks">No data found in the report table to export.</div>';
        Swal.fire({
            icon: 'warning',
            title: 'No Data to Export',
            text: 'The current filter selection resulted in no tasks to download.',
            confirmButtonColor: '#dc143c'
        });
        return;
    }

    // Prepare data for Excel
    const dataToExport = filteredTasks.map(task => {
        const status = task.completedDate ?
            `${task.completionStatus} (${formatDate(task.completedDate)})` :
            'Pending';

        return {
            'Organization': task.orgName || 'N/A',
            'Employee Name': task.personName,
            'User ID': task.personUserId,
            'Task Name': task.taskName,
            'Planned Date': formatDate(task.plannedDate),
            'Frequency': task.frequency,
            'Type': task.type,
            'Proof Required': task.proofRequired,
            'Completion Status': status,
            'Assigned By': task.assignedBy,
        };
    });

    exportToExcel(dataToExport, 'Task_Report_Export');

    Swal.fire({
        icon: 'success',
        title: 'Download Started!',
        text: `${dataToExport.length} records are being downloaded.`,
        confirmButtonColor: '#dc143c',
        timer: 3000
    });
}

function exportToExcel(data, filename) {
    if (data.length === 0) return;

    // Get the headers from the first object keys
    const headers = Object.keys(data[0]);

    // Convert object data to CSV rows
    let csvContent = headers.join(',') + '\r\n';

    data.forEach(item => {
        const row = headers.map(header => {
            // Escape double quotes and enclose field in double quotes
            let field = item[header] !== undefined ? item[header] : '';
            if (typeof field === 'string') {
                field = field.replace(/"/g, '""');
                return `"${field}"`;
            }
            return `"${field}"`;
        }).join(',');
        csvContent += row + '\r\n';
    });

    // Create a Blob and trigger download
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');

    if (link.download !== undefined) {
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);
        link.setAttribute('download', filename + '.csv');
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }
}

function displayExportSummary(data, container) {
    // This is used for performance, not print.
}

function generatePerformanceReport() {
    const orgFilter = isSuperAdmin ? document.getElementById('perfFilterOrg').value : currentUser.orgId;
    const dateFrom = document.getElementById('perfDateFrom').value;
    const dateTo = document.getElementById('perfDateTo').value;

    if (!dateFrom || !dateTo) {
        Swal.fire({
            icon: 'error',
            title: 'Error!',
            text: 'Please select both date ranges',
            confirmButtonColor: '#dc143c'
        });
        return;
    }

    const fromDate = new Date(dateFrom);
    const toDate = new Date(dateTo);

    // Get all tasks in date range
    const allTasksInRange = [
        ...tasks.filter(t => {
            const pd = new Date(t.plannedDate);
            return pd >= fromDate && pd <= toDate;
        }),
        ...completedTasks.filter(t => {
            const pd = new Date(t.plannedDate);
            return pd >= fromDate && pd <= toDate;
        }),
        ...removedTasks.filter(t => {
            const pd = new Date(t.plannedDate);
            return pd >= fromDate && pd <= toDate;
        })
    ];

    // Filter by organization if selected
    let filteredTasks = allTasksInRange;
    if (orgFilter) {
        const org = organizations.find(o => o.id == orgFilter);
        if (org) {
            filteredTasks = allTasksInRange.filter(t => t.orgName === org.name);
        }
    } else if (!isSuperAdmin) {
        filteredTasks = allTasksInRange.filter(t => t.orgName === currentUser.orgName);
    }

    // Group by organization and employee
    const orgStats = {};

    filteredTasks.forEach(task => {
        if (!orgStats[task.orgName]) {
            orgStats[task.orgName] = {};
        }

        if (!orgStats[task.orgName][task.personUserId]) {
            orgStats[task.orgName][task.personUserId] = {
                name: task.personName,
                userId: task.personUserId,
                orgName: task.orgName,
                tasks: []
            };
        }

        orgStats[task.orgName][task.personUserId].tasks.push(task);
    });

    // Calculate stats
    const employeeStats = [];

    Object.keys(orgStats).forEach(orgName => {
        Object.keys(orgStats[orgName]).forEach(userId => {
            const empData = orgStats[orgName][userId];
            const empTasks = empData.tasks;

            const empCompleted = completedTasks.filter(t => {
                const pd = new Date(t.plannedDate);
                return t.personUserId === userId && pd >= fromDate && pd <= toDate;
            });

            const totalAssigned = empTasks.length;
            const totalDone = empCompleted.length;
            const totalNotDone = totalAssigned - totalDone;

            const onTime = empCompleted.filter(t => t.completionStatus === 'On Time' || t.completedDate <= t.plannedDate).length;
            const late = totalDone - onTime;

            const points = empCompleted.reduce((sum, t) => {
                const pts = t.type === 'Critical' ? 3 : t.type === 'Important' ? 2 : 1;
                return sum + pts;
            }, 0);

            const achievement = totalAssigned > 0 ? ((totalDone / totalAssigned) * 100).toFixed(2) : 0;

            if (totalAssigned > 0) {
                employeeStats.push({
                    orgName: empData.orgName,
                    name: empData.name,
                    userId: empData.userId,
                    totalAssigned,
                    totalDone,
                    totalNotDone,
                    onTime,
                    late,
                    points,
                    achievement
                });
            }
        });
    });

    // Sort by points
    const sortedStats = employeeStats.sort((a, b) => b.points - a.points);

    if (sortedStats.length === 0) {
        document.getElementById('performanceTable').innerHTML = '<div class="no-tasks">No data found for selected date range</div>';
        document.getElementById('performanceChartContainer').style.display = 'none';
        return;
    }

    renderPerformanceTable(sortedStats, dateFrom, dateTo, orgFilter);
    renderPerformanceChart(sortedStats);
}
function renderPerformanceTable(stats, dateFrom, dateTo, orgFilter) {
    const container = document.getElementById('performanceTable');

    let html = `
        <div style="display: flex; justify-content: flex-end; margin-bottom: 15px;">
            <button class="btn btn-primary" onclick="showNotDoneTasks('${dateFrom}', '${dateTo}', '${orgFilter}')">
                View Tasks Not Done
            </button>
        </div>
        <table>
            <thead>
                <tr>
                    <th>Rank</th>`;

    if (isSuperAdmin && !orgFilter) {
        html += '<th>Organization</th>';
    }

    html += `
                    <th>Employee Name</th>
                    <th>Total Assigned</th>
                    <th>Total Done</th>
                    <th>Not Done</th>
                    <th>On Time</th>
                    <th>Late</th>
                    <th>Points</th>
                    <th>Achievement %</th>
                </tr>
            </thead>
            <tbody>
    `;

    stats.forEach((stat, index) => {
        html += '<tr>';
        html += `<td>${index + 1}</td>`;

        if (isSuperAdmin && !orgFilter) {
            html += `<td>${stat.orgName}</td>`;
        }

        html += `
            <td>${stat.name}</td>
            <td>${stat.totalAssigned}</td>
            <td>${stat.totalDone}</td>
            <td>${stat.totalNotDone}</td>
            <td>${stat.onTime}</td>
            <td>${stat.late}</td>
            <td><strong>${stat.points}</strong></td>
            <td><strong>${stat.achievement}%</strong></td>
        </tr>`;
    });

    html += '</tbody></table>';
    container.innerHTML = html;
}

function renderPerformanceChart(stats) {
    const ctx = document.getElementById('performanceChart');
    const chartContainer = document.getElementById('performanceChartContainer');
    chartContainer.style.display = 'block';

    if (performanceChart) {
        performanceChart.destroy();
    }

    performanceChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: stats.map(s => s.name),
            datasets: [
                {
                    label: 'Total Assigned',
                    data: stats.map(s => s.totalAssigned),
                    backgroundColor: 'rgba(220, 20, 60, 0.6)',
                    borderColor: 'rgba(220, 20, 60, 1)',
                    borderWidth: 1
                },
                {
                    label: 'Total Done',
                    data: stats.map(s => s.totalDone),
                    backgroundColor: 'rgba(40, 167, 69, 0.6)',
                    borderColor: 'rgba(40, 167, 69, 1)',
                    borderWidth: 1
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: true,
            scales: {
                y: {
                    beginAtZero: true
                }
            },
            plugins: {
                title: {
                    display: true,
                    text: 'Total Tasks vs Total Done',
                    font: {
                        size: 18
                    }
                }
            }
        }
    });
}

function showNotDoneTasks(dateFrom, dateTo, orgFilter) {
    const fromDate = new Date(dateFrom);
    const toDate = new Date(dateTo);

    let notDoneTasks = [
        ...tasks.filter(t => {
            const pd = new Date(t.plannedDate);
            return pd >= fromDate && pd <= toDate;
        }),
        ...removedTasks.filter(t => {
            const pd = new Date(t.plannedDate);
            return pd >= fromDate && pd <= toDate;
        })
    ];

    if (orgFilter) {
        const org = organizations.find(o => o.id == orgFilter);
        if (org) {
            notDoneTasks = notDoneTasks.filter(t => t.orgName === org.name);
        }
    } else if (!isSuperAdmin) {
        notDoneTasks = notDoneTasks.filter(t => t.orgName === currentUser.orgName);
    }

    const container = document.getElementById('notDoneTasksTable');

    if (notDoneTasks.length === 0) {
        container.innerHTML = '<div class="no-tasks">No tasks not done in this period</div>';
    } else {
        let html = `
            <table>
                <thead>
                    <tr>`;

        if (isSuperAdmin && !orgFilter) {
            html += '<th>Organization</th>';
        }

        html += `
                        <th>Employee Name</th>
                        <th>Task Name</th>
                        <th>Frequency</th>
                        <th>Planned Date</th>
                        <th>Type</th>
                        <th>Assigned By</th>
                        <th>Status</th>
                    </tr>
                </thead>
                <tbody>
        `;

        notDoneTasks.forEach(task => {
            const status = task.removedDate ? 'Removed' : 'Pending';
            html += '<tr>';

            if (isSuperAdmin && !orgFilter) {
                html += `<td>${task.orgName}</td>`;
            }

            html += `
                <td>${task.personName}</td>
                <td>${task.taskName}</td>
                <td>${task.frequency}</td>
                <td>${formatDate(task.plannedDate)}</td>
                <td>${task.type}</td>
                <td>${task.assignedBy}</td>
                <td>${status}</td>
            </tr>`;
        });

        html += '</tbody></table>';
        container.innerHTML = html;
    }

    document.getElementById('notDoneModal').classList.add('active');
}

function addUserToOrg(orgId) {
    const org = organizations.find(o => o.id == orgId);
    if (!org) return;

    Swal.fire({
        title: 'Add User',
        html: `
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px;">
        <select id="newUserRole" class="swal2-input" style="grid-column: span 2; display: block; width: 100%; padding: 10px;">
            <option value="">Select Role</option>
            <option value="owner">Owner</option>
            <option value="staff">Staff</option>
        </select>
        <input type="text" id="newUserName" class="swal2-input" placeholder="Name" style="width: 100%; padding: 10px;">
        <input type="text" id="newUserUserId" class="swal2-input" placeholder="User ID" style="width: 100%; padding: 10px;">
        <input type="password" id="newUserPassword" class="swal2-input" placeholder="Password" style="grid-column: span 2; width: 100%; padding: 10px;">
    </div>
`,
        confirmButtonText: 'Add User',
        confirmButtonColor: '#dc143c',
        showCancelButton: true,
        preConfirm: () => {
            const role = document.getElementById('newUserRole').value;
            const name = document.getElementById('newUserName').value;
            const userId = document.getElementById('newUserUserId').value;
            const password = document.getElementById('newUserPassword').value;

            if (!role) {
                Swal.showValidationMessage('Please select a role');
                return false;
            }

            if (!name || !userId || !password) {
                Swal.showValidationMessage('Please fill all fields');
                return false;
            }

            if (role === 'owner' && org.owners.length >= 3) {
                Swal.showValidationMessage('Maximum 3 owners allowed per organization');
                return false;
            }

            const allUsers = getAllUsers();
            if (allUsers.find(u => u.userId === userId)) {
                Swal.showValidationMessage('User ID already exists');
                return false;
            }

            return { role, name, userId, password };
        }
    }).then(async (result) => { // ADD async HERE
        if (result.isConfirmed) {
            const apiResult = await fetchData('ADD_USER_TO_ORG', {
                orgId: orgId,
                role: result.value.role,
                user: result.value
            });

            if (apiResult && apiResult.success) {
                await loadAllData();
                renderOrganizations();
                populateOrgDropdowns();
                populatePrintDropdowns();

                Swal.fire({
                    icon: 'success',
                    title: 'User Added!',
                    text: `${result.value.role === 'owner' ? 'Owner' : 'Staff'} has been added successfully`,
                    confirmButtonColor: '#dc143c',
                    timer: 2000
                });
            }
        }
    });
}

// Bulk Upload/Tab Logic
function switchTaskTab(mode) {
    const singleTab = document.getElementById('singleTaskTab');
    const bulkTab = document.getElementById('bulkTaskTab');
    const singleContainer = document.getElementById('singleTaskContainer');
    const bulkContainer = document.getElementById('bulkTaskContainer');

    if (mode === 'single') {
        singleTab.classList.add('active');
        bulkTab.classList.remove('active');
        singleContainer.style.display = 'block';
        bulkContainer.style.display = 'none';
        document.getElementById('assignTaskForm').reset();
        handleFrequencyChange(); // Reset single form display
    } else {
        bulkTab.classList.add('active');
        singleTab.classList.remove('active');
        bulkContainer.style.display = 'block';
        singleContainer.style.display = 'none';

        // Reset and initialize bulk form
        document.getElementById('bulkAssignTaskForm').reset();
        updateBulkEmployeeDropdown();
        document.getElementById('bulkTaskRows').innerHTML = ''; // Clear rows
        addTaskRow(); // Add initial empty row
    }
}

function updateBulkEmployeeDropdown() {
    const orgId = document.getElementById('bulkTaskOrg').value;
    const personSelect = document.getElementById('bulkPersonName');

    personSelect.innerHTML = '<option value="">Select Employee</option>';

    if (orgId) {
        // Filter users by organization
        let users = getAllUsers().filter(u => u.orgId == orgId);

        // Staff Restriction: Staff can only assign to other Staff, not Owners
        if (currentUser.role === 'staff' && !isSuperAdmin) {
            users = users.filter(u => u.role === 'staff');
        }

        users.forEach(user => {
            const option = document.createElement('option');
            option.value = user.userId;
            option.textContent = user.name;
            personSelect.appendChild(option);
        });
    }
}

function generateFrequencyDetailsHtml(idPrefix, required = true) {
    const req = required ? 'required' : '';
    const reqClass = required ? ' required' : '';
    const populateDates = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');

    return `
        <div class="freq-details-container" data-freq-type="D" style="display: none;">
            <div class="freq-options-field">
                <label>Start Date <span class="${reqClass}">*</span></label>
                <input type="date" class="${idPrefix}-date" ${req}>
            </div>
            <div class="freq-options-field">
                <label>Up to Date <span class="${reqClass}">*</span></label>
                <input type="date" class="${idPrefix}-upto" ${req}>
            </div>
        </div>
        <div class="freq-details-container" data-freq-type="W" style="display: none;">
            <div class="freq-options-field">
                <label>Day of Week <span class="${reqClass}">*</span></label>
                <select class="${idPrefix}-weekday" ${req}>
                    <option value="">Select Day</option>
                    <option value="0">Sun</option><option value="1">Mon</option><option value="2">Tue</option>
                    <option value="3">Wed</option><option value="4">Thu</option><option value="5">Fri</option>
                    <option value="6">Sat</option>
                </select>
            </div>
            <div class="freq-options-field">
                <label>Up to Date <span class="${reqClass}">*</span></label>
                <input type="date" class="${idPrefix}-upto" ${req}>
            </div>
        </div>
        <div class="freq-details-container" data-freq-type="M" style="display: none;">
            <div class="freq-options-field">
                <label>Date of Month <span class="${reqClass}">*</span></label>
                <select class="${idPrefix}-monthdate" ${req}>
                    <option value="">Select Date</option>
                    ${populateDates}
                </select>
            </div>
            <div class="freq-options-field">
                <label>Up to Date <span class="${reqClass}">*</span></label>
                <input type="date" class="${idPrefix}-upto" ${req}>
            </div>
        </div>
        <div class="freq-details-container" data-freq-type="Q" style="display: none;">
             <div class="freq-options-field">
                <label>Start Date <span class="${reqClass}">*</span></label>
                <input type="date" class="${idPrefix}-date" ${req}>
            </div>
            <div class="freq-options-field">
                <label>Up to Date <span class="${reqClass}">*</span></label>
                <input type="date" class="${idPrefix}-upto" ${req}>
            </div>
        </div>
        <div class="freq-details-container" data-freq-type="Y" style="display: none;">
            <div class="freq-options-field">
                <label>Task Date <span class="${reqClass}">*</span></label>
                <input type="date" class="${idPrefix}-date" ${req}>
            </div>
            <div class="freq-options-field">
                <label>Deadline <span class="${reqClass}">*</span></label>
                <input type="datetime-local" class="${idPrefix}-datetime" ${req}>
            </div>
        </div>
    `;
}

function addTaskRow() {
    const tbody = document.getElementById('bulkTaskRows');
    const rowIndex = tbody.children.length; // Unique index for classes
    const newRow = document.createElement('tr');
    newRow.className = 'bulk-task-row';

    // Set column styles explicitly for the row
    newRow.innerHTML = `
        <td style="width: 20%;"><input type="text" class="bulk-task-name" placeholder="Task Name" required data-index="${rowIndex}"></td>
        <td style="width: 15%;">
            <select class="bulk-task-freq" required data-index="${rowIndex}">
                <option value="">Select</option>
                <option value="D">Daily</option>
                <option value="W">Weekly</option>
                <option value="M">Monthly</option>
                <option value="Q">Quarterly</option>
                <option value="Y">Yearly</option>
            </select>
        </td>
        <td style="width: 15%;">
            <select class="bulk-task-type" required data-index="${rowIndex}">
                <option value="">Select</option>
                <option value="Critical">Critical</option>
                <option value="Important">Important</option>
                <option value="Non Important">Not Important</option>
            </select>
        </td>
        <td style="width: 15%;">
            <select class="bulk-proof-required" data-index="${rowIndex}">
                <option value="No">No</option>
                <option value="Yes">Yes</option>
            </select>
        </td>
        <td class="freq-details-cell" data-index="${rowIndex}" style="width: 30%;">
            ${generateFrequencyDetailsHtml(`bulk-task-${rowIndex}`, true)}
        </td>
        <td style="width: 5%;">
            <button type="button" class="remove-task-btn" data-index="${rowIndex}">×</button>
        </td>
    `;

    tbody.appendChild(newRow);

    // Attach listeners
    newRow.querySelector('.bulk-task-freq').addEventListener('change', (e) => handleBulkFrequencyChange(e.target));
    newRow.querySelector('.remove-task-btn').addEventListener('click', (e) => {
        // Find the closest 'tr' element and remove it
        e.target.closest('tr').remove();
    });
}

function handleBulkFrequencyChange(selectElement) {
    const freq = selectElement.value;
    const detailsCell = selectElement.closest('tr').querySelector('.freq-details-cell');

    // Safety check
    if (!detailsCell) return;

    const containers = detailsCell.querySelectorAll('.freq-details-container');

    // 1. Hide all, remove required attribute
    containers.forEach(container => {
        container.style.display = 'none';
        container.querySelectorAll('input, select').forEach(input => input.removeAttribute('required'));
    });

    // 2. Show the relevant container and set required attributes
    const activeContainer = detailsCell.querySelector(`[data-freq-type="${freq}"]`);
    if (activeContainer) {
        activeContainer.style.display = 'grid'; // Use grid for 2-column detail layout
        activeContainer.querySelectorAll('input, select').forEach(input => input.setAttribute('required', 'true'));
    }
}

async function handleBulkAssignTask(e) { // Already async, good.
    e.preventDefault();

    const orgId = document.getElementById('bulkTaskOrg').value;
    const personUserId = document.getElementById('bulkPersonName').value;
    const org = organizations.find(o => o.id == orgId);
    const person = getAllUsers().find(u => u.userId === personUserId);

    if (!org || !person) {
        Swal.fire({
            icon: 'error',
            title: 'Error',
            text: 'Please select an **Organization** and an **Employee**.',
            confirmButtonColor: '#dc143c'
        });
        return;
    }

    // Check if the assigned person is a Staff member
    const isAssignedStaff = person.role === 'staff' && !isSuperAdmin;

    const taskRows = document.querySelectorAll('#bulkTaskRows tr');
    const newTasks = [];

    if (taskRows.length === 0) {
        Swal.fire({
            icon: 'warning',
            title: 'No Tasks',
            text: 'Please add at least one task row.',
            confirmButtonColor: '#dc143c'
        });
        return;
    }

    // Use a standard for loop to enable async/await-style returns
    for (let i = 0; i < taskRows.length; i++) {
        const row = taskRows[i];
        const rowNumber = i + 1;

        // --- 1. Get Core Task Data ---
        const freqSelect = row.querySelector('.bulk-task-freq');
        const freq = freqSelect ? freqSelect.value : '';
        const name = row.querySelector('.bulk-task-name').value.trim();
        const type = row.querySelector('.bulk-task-type').value;
        const proof = row.querySelector('.bulk-proof-required').value;
        const detailsCell = row.querySelector('.freq-details-cell');
        const rowIndex = detailsCell.dataset.index;

        // --- 2. Complication Fix B: Staff Restriction Check ---
        if (isAssignedStaff && freq !== 'Y') {
            Swal.fire({
                icon: 'error',
                title: 'Assignment Restriction',
                text: `Task "${name}" in row ${rowNumber}: Staff can only be assigned **Yearly** tasks.`,
                confirmButtonColor: '#dc143c'
            });
            return; // Stop the entire bulk process
        }


        if (!freq || !name || !type) {
            Swal.fire({
                icon: 'warning',
                title: 'Incomplete Task',
                text: `Task in row ${rowNumber} is missing a name, frequency, or type.`,
                confirmButtonColor: '#dc143c'
            });
            return;
        }

        // --- 3. Validation & Date Field Read (Fix A: Robust Validation) ---
        // We ensure that all required date fields for the selected frequency are filled in the UI.

        let dateInput = null; // Start Date / Task Date
        let uptoInput = null; // Upto Date
        let datetimeInput = null; // Yearly Deadline Time
        let missingField = false;

        const detailsContainer = detailsCell.querySelector(`[data-freq-type="${freq}"]`);

        // Check date input requirements
        if (freq === 'D' || freq === 'Q' || freq === 'Y' || freq === 'W' || freq === 'M') {
            dateInput = detailsContainer.querySelector(`.${rowIndex}-date`);
            // Only D, Q, Y uses this field directly in single task, but we use it for M/W source now
            if (dateInput && !dateInput.value) missingField = true;
        }

        // Check recurrence end date input requirements
        if (freq === 'D' || freq === 'Q' || freq === 'W' || freq === 'M') {
            uptoInput = detailsContainer.querySelector(`.${rowIndex}-upto`);
            if (uptoInput && !uptoInput.value) missingField = true;
        }

        // Check datetime deadline input requirements (only for Yearly)
        if (freq === 'Y') {
            datetimeInput = detailsContainer.querySelector(`.${rowIndex}-datetime`);
            if (datetimeInput && !datetimeInput.value) missingField = true;
        }

        if (missingField) {
            Swal.fire({
                icon: 'error',
                title: 'Missing Date/Time Data',
                text: `Please fill all required date/time fields for the task in row **${rowNumber}**.`,
                confirmButtonColor: '#dc143c'
            });
            return;
        }

        // --- 4. Data Derivation & Task Generation ---

        let startDate, uptoDate, freqData = { frequency: freq };

        if (freq === 'D' || freq === 'Q') {
            // D/Q: Use Start Date and Upto Date directly
            startDate = new Date(dateInput.value);
            uptoDate = new Date(uptoInput.value);
            freqData.startDate = startDate.toISOString();
        } else if (freq === 'W') {
            // W: Derive weekDay from Start Date, use Upto Date
            const tempDate = new Date(dateInput.value);
            freqData.weekDay = tempDate.getDay(); // Get the day index (0-6) from the Start Date
            uptoDate = new Date(uptoInput.value);
            startDate = new Date(); // Placeholder start date for generateTasks
        } else if (freq === 'M') {
            // M: Derive monthDate from Start Date, use Upto Date
            const tempDate = new Date(dateInput.value);
            freqData.monthDate = tempDate.getDate(); // Get the day of the month (1-31)
            uptoDate = new Date(uptoInput.value);
            startDate = new Date(); // Placeholder start date for generateTasks
        } else if (freq === 'Y') {
            // Y: Use Task Date (Detail 1) and Deadline DateTime (Detail 2)
            startDate = new Date(dateInput.value);
            uptoDate = new Date(datetimeInput.value);
            freqData.startDate = startDate.toISOString();
        }


        // --- 5. Generate Task Instances ---
        const generatedTasks = generateTasks({
            orgName: org.name,
            personName: person.name,
            personUserId: person.userId,
            taskFreq: freq,
            startDate,
            uptoDate,
            taskName: name,
            taskType: type,
            proofRequired: proof,
            freqData,
            assignedBy: currentUser.name,
            assignedByUserId: currentUser.userId
        });

        newTasks.push(...generatedTasks);
    } // End of taskRows loop

    // --- 6. Final Submission ---
    if (newTasks.length > 0) {
        // API Call
        const result = await fetchData('BULK_ASSIGN_TASK', { tasks: newTasks });

        if (result && result.success) {
            await loadAllData();

            document.getElementById('assignTaskModal').classList.remove('active');
            renderTasks();

            Swal.fire({
                icon: 'success',
                title: 'Success!',
                text: `${newTasks.length} total individual task instances assigned across ${taskRows.length} tasks!`,
                confirmButtonColor: '#dc143c'
            });
        }
    } else {
        Swal.fire({
            icon: 'warning',
            title: 'No Tasks Generated',
            text: 'No tasks were created. Please check if your frequency ranges or dates are valid.',
            confirmButtonColor: '#dc143c'
        });
    }
}
// Global definition of required Excel/CSV headers for mapping
const EXCEL_HEADERS = [
    'Task Name',
    'Frequency', // D, W, M, Q, Y
    'Type', // Critical, Important, Non Important
    'Proof Required', // Yes, No
    'Start Date', // DD-MM-YYYY (or Date/Time for Yearly deadline)
    'Upto which date' // DD-MM-YYYY (or Date/Time for Yearly deadline)
];

function handleExcelUpload(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function (event) {
        const data = new Uint8Array(event.target.result);
        // Force datemode to 1 (1900 system) and raw to false for better date handling
        const workbook = XLSX.read(data, { type: 'array', cellDates: true, dateNF: "dd-mm-yyyy" });

        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];

        // Convert sheet to JSON array, forcing values to formatted strings (raw: false)
        const jsonTasks = XLSX.utils.sheet_to_json(worksheet, {
            header: EXCEL_HEADERS,
            raw: false,
            dateNF: "dd-mm-yyyy", // Apply date formatting to output
            defval: "" // Ensure missing cells are empty strings, not undefined
        });

        // Remove the header row if it's included
        let tasksToProcess = jsonTasks.slice(1);

        if (tasksToProcess.length === 0) {
            Swal.fire({
                icon: 'error',
                title: 'Empty Data',
                text: 'The file contains no data or headers are incorrect.',
                confirmButtonColor: '#dc143c'
            });
            return;
        }

        // Clear existing rows and populate table
        const tbody = document.getElementById('bulkTaskRows');
        tbody.innerHTML = '';

        tasksToProcess.forEach(task => {
            if (task['Task Name'] && task['Frequency']) {
                addTaskRowFromExcel(task);
            }
        });

        Swal.fire({
            icon: 'success',
            title: 'File Loaded!',
            text: `${tasksToProcess.length} tasks loaded into the table for review.`,
            confirmButtonColor: '#dc143c'
        });
    };
    reader.readAsArrayBuffer(file);
}

function addTaskRowFromExcel(taskData) {
    const tbody = document.getElementById('bulkTaskRows');
    const rowIndex = tbody.children.length;
    const newRow = document.createElement('tr');
    newRow.className = 'bulk-task-row';

    // Set defaults if data is missing
    const freq = (taskData['Frequency'] || '').charAt(0).toUpperCase();
    const type = taskData['Type'] || 'Non Important';
    const proof = taskData['Proof Required'] || 'No';

    const detail1 = taskData['Start Date'] || '';
    const detail2 = taskData['Upto which date'] || '';

    // Helper to robustly parse DD-MM-YYYY dates from Excel
    const formatDateForInput = (dateString, isDateTime) => {
        if (!dateString) return '';

        // Try to parse common formats: DD-MM-YYYY or DD/MM/YYYY
        const parts = dateString.match(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/);
        let date;

        if (parts) {
            // Reformat to YYYY-MM-DD for standard JS Date object (Note: Month is parts[2]-1)
            date = new Date(`${parts[3]}-${parts[2]}-${parts[1]}`);
        } else {
            // Fallback for YYYY or recognized string date formats
            date = new Date(dateString);
        }

        if (isNaN(date.getTime())) return '';

        if (isDateTime || freq === 'Y') {
            // Return ISO format for datetime-local
            return date.toISOString().substring(0, 16);
        }
        // Return YYYY-MM-DD format for date input
        return date.toISOString().split('T')[0];
    };


    // Populate the row
    newRow.innerHTML = `
        <td style="width: 20%;"><input type="text" class="bulk-task-name" placeholder="Task Name" required data-index="${rowIndex}" value="${taskData['Task Name'] || ''}"></td>
        <td style="width: 15%;">
            <select class="bulk-task-freq" required data-index="${rowIndex}">
                <option value="">Select</option>
                <option value="D" ${freq === 'D' ? 'selected' : ''}>Daily</option>
                <option value="W" ${freq === 'W' ? 'selected' : ''}>Weekly</option>
                <option value="M" ${freq === 'M' ? 'selected' : ''}>Monthly</option>
                <option value="Q" ${freq === 'Q' ? 'selected' : ''}>Quarterly</option>
                <option value="Y" ${freq === 'Y' ? 'selected' : ''}>Yearly</option>
            </select>
        </td>
        <td style="width: 15%;">
            <select class="bulk-task-type" required data-index="${rowIndex}">
                <option value="">Select</option>
                <option value="Critical" ${type === 'Critical' ? 'selected' : ''}>Critical</option>
                <option value="Important" ${type === 'Important' ? 'selected' : ''}>Important</option>
                <option value="Non Important" ${type === 'Non Important' ? 'selected' : ''}>Not Important</option>
            </select>
        </td>
        <td style="width: 15%;">
            <select class="bulk-proof-required" data-index="${rowIndex}">
                <option value="No" ${proof === 'No' ? 'selected' : ''}>No</option>
                <option value="Yes" ${proof === 'Yes' ? 'selected' : ''}>Yes</option>
            </select>
        </td>
        <td class="freq-details-cell" data-index="${rowIndex}" style="width: 30%;">
            ${generateFrequencyDetailsHtml(`bulk-task-${rowIndex}`, true)}
        </td>
        <td style="width: 5%;">
            <button type="button" class="remove-task-btn" data-index="${rowIndex}">×</button>
        </td>
    `;

    tbody.appendChild(newRow);

    // Manually set frequency-specific field values and show the container
    const detailsCell = newRow.querySelector('.freq-details-cell');
    const activeContainer = detailsCell.querySelector(`[data-freq-type="${freq}"]`);

    if (activeContainer) {
        // 1. Show the correct container and set required attributes
        activeContainer.style.display = 'grid';
        activeContainer.querySelectorAll('input, select').forEach(input => input.setAttribute('required', 'true'));

        // 2. Populate values based on frequency
        if (freq === 'D' || freq === 'Q' || freq === 'Y') {
            // Detail 1 is Start Date / Task Date
            activeContainer.querySelector(`.${rowIndex}-date`).value = formatDateForInput(detail1);
        }

        if (freq === 'D' || freq === 'Q' || freq === 'W' || freq === 'M') {
            // Detail 2 is Upto Date for recurring tasks
            const uptoInput = activeContainer.querySelector(`.${rowIndex}-upto`);
            if (uptoInput) uptoInput.value = formatDateForInput(detail2);
        }

        if (freq === 'Y') {
            // Detail 2 is Deadline (Datetime)
            const datetimeInput = activeContainer.querySelector(`.${rowIndex}-datetime`);
            if (datetimeInput) datetimeInput.value = formatDateForInput(detail2, true);
        }

        // W & M: We leave the weekday/monthdate select fields empty and rely on bulk assign logic to calculate from Start Date.
    }


    // Attach listeners
    newRow.querySelector('.bulk-task-freq').addEventListener('change', (e) => handleBulkFrequencyChange(e.target));
    newRow.querySelector('.remove-task-btn').addEventListener('click', (e) => {
        e.target.closest('tr').remove();
    });
}
