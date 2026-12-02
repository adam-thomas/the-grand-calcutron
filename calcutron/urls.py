from django.contrib import admin
from django.urls import path, include
from django.contrib.staticfiles.urls import staticfiles_urlpatterns

from . import views


app_name = "calcutron"


urlpatterns = [
    path("admin/", admin.site.urls, name="admin"),
    path("accounts/", include("django.contrib.auth.urls")),

    path("health_check/", views.LoginHealthCheck.as_view(), name="health_check"),
    path("load_task/", views.LoadTaskView.as_view(), name="load_task"),
    path("load_task/<int:pk>/", views.LoadTaskView.as_view(), name="load_task"),
    path("new/", views.CreateTaskView.as_view(), name="new"),
    path("task/<int:pk>/", views.GetDeleteTaskView.as_view(), name="get_delete"),
    path("edit/", views.BulkEditTaskView.as_view(), name="edit"),

    path("", views.MainView.as_view(), name="main"),
    path("<int:task_id>/", views.MainView.as_view(), name="main_with_task_id"),
]

urlpatterns += staticfiles_urlpatterns()
