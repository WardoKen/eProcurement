from pathlib import Path

from django.contrib import admin
from django.core.exceptions import SuspiciousFileOperation
from django.http import Http404
from django.urls import include, path
from django.utils._os import safe_join
from django.views.decorators.clickjacking import xframe_options_exempt
from django.views.static import serve

from api import file_store


# Exempt from X-Frame-Options so generated PDFs (e.g. the RFQ preview) can be
# embedded in an <iframe> from the frontend origin.
@xframe_options_exempt
def serve_upload(request, path):
    """Serve a file from uploads/, first fetching it from S3 if the server's
    disk no longer has it (see api/file_store.py)."""
    root = file_store.uploads_root()
    try:
        local_path = Path(safe_join(str(root), path))
    except SuspiciousFileOperation:  # the path tried to leave uploads/
        raise Http404('File not found')
    file_store.pull(local_path)
    return serve(request, path, document_root=str(root))


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include("api.urls")),
    path("uploads/<path:path>", serve_upload),
]
