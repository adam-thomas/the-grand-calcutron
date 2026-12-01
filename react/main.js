// Required by Webpack Less build
require("../calcutron/static/styles/main.less");

import $ from "jquery";
import React from "react";
import ReactDOM from "react-dom";

import taskState from "./state_management/state";
import {BaseRoutedApp} from "./navigation/router";


// Track the DOM element that React will be added to.
let target;

// Store a pointer to a repeating task data reload.
let reloadTaskInterval = null;


// Update taskState.screen_width to reflect the current size of the window.
function saveScreenWidth() {
    taskState.screen_width = $(window).width();
}


// Start the automatic task reloading. It fires once every 30 seconds.
// TODO: Show the loading state visibly in the UI.
function startAutoReload(run_immediately) {
    if (run_immediately) {
        taskState.loadTasks(taskState.active_task.id, true);
    }

    if (reloadTaskInterval) {
        return;
    }

    reloadTaskInterval = setInterval(
        () => taskState.loadTasks(taskState.active_task.id, true),
        30 * 1000
    );
}


// Stop the auto-reload again.
function stopAutoReload() {
    if (reloadTaskInterval !== null) {
        clearInterval(reloadTaskInterval);
        reloadTaskInterval = null;
    }
}


// Fill out the taskState and start up the React UI.
function initialise() {
    // Grab the element we're injecting into.
    target = document.getElementById("app");

    // If this element can't be found, we're not on the right page - for example,
    // we might be on the login page - so skip the rest of the initialisation.
    if (!target) {
        return;
    }
    
    // Create the React UI.
    saveScreenWidth();
    ReactDOM.render(<BaseRoutedApp />, target);

    // Get the CSRF token we added, and store it in the state.
    taskState.csrf = $(target).children("input[name=csrfmiddlewaretoken]").val();

    // Reinitialise the UI if the window is resized.
    $(window).resize(saveScreenWidth);

    // Reload the current task automatically while the page is focused.
    // Loading the starting task is done via the React Router navigation action
    // (which calls taskState.switchToTaskId).
    startAutoReload(false);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            startAutoReload(true);
        } else {
            stopAutoReload();
        }
    });
}


// Call initialise() when the page is ready.
$(document).ready(initialise);
