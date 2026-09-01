# QUYET Remote relay server

Máy chủ chuyển tiếp ảnh và thao tác giữa Android Host và iPhone Controller.

## Chạy bằng Docker

```bash
docker build -t quyet-remote .
docker run -d --restart unless-stopped -p 8080:8080 --name quyet-remote quyet-remote
curl http://127.0.0.1:8080/health
```

Đặt máy chủ sau Caddy, Nginx hoặc Cloudflare để đường dẫn công khai là
`wss://remote.tenmien.com/ws`. Không dùng `ws://` ngoài mạng nội bộ.

Ví dụ Caddy:

```text
remote.tenmien.com {
    reverse_proxy 127.0.0.1:8080
}
```

## Giới hạn bản v1

- Phòng kết nối lưu trong RAM; khởi động lại server sẽ ngắt phiên.
- Chỉ một Controller cho mỗi Android Host.
- Giới hạn 5 lần sai PIN rồi khóa IP 15 phút.
- Hình JPEG khoảng 2–3 FPS, phù hợp thao tác từ xa cơ bản. Nâng cấp WebRTC ở bản sau để đạt FPS cao hơn.
