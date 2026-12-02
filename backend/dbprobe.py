"""Deploy diagnostic: how long the MySQL server takes to answer from this host.

Run before startup on the host (e.g. Render's start command:
``python dbprobe.py; python manage.py migrate && gunicorn ...``). Each line
starts with DBPROBE so it is easy to find in the logs. It reads the same DB_*
variables as settings.py and never prints the password.
"""
import os
import socket
import time

HOST = os.getenv('DB_HOST', 'localhost')
PORT = int(os.getenv('DB_PORT', '3306'))


def raw_greeting(attempt):
    started = time.time()
    try:
        sock = socket.create_connection((HOST, PORT), timeout=30)
        connected = time.time() - started
        sock.settimeout(60)
        data = sock.recv(64)
        sock.close()
        print(f'DBPROBE raw {attempt}: tcp {connected:.2f}s, greeting {time.time() - started:.2f}s, '
              f'{len(data)} bytes {data[5:12]!r}', flush=True)
    except Exception as exc:
        print(f'DBPROBE raw {attempt}: FAILED after {time.time() - started:.2f}s: '
              f'{type(exc).__name__}: {exc}', flush=True)


def driver_connect(attempt):
    import MySQLdb

    started = time.time()
    try:
        conn = MySQLdb.connect(
            host=HOST, port=PORT,
            user=os.getenv('DB_USER', 'root'), passwd=os.getenv('DB_PASSWORD', ''),
            db=os.getenv('DB_NAME', 'eprocure'),
            connect_timeout=int(os.getenv('DB_CONNECT_TIMEOUT', '30')),
        )
        conn.close()
        print(f'DBPROBE driver {attempt}: OK in {time.time() - started:.2f}s', flush=True)
    except Exception as exc:
        print(f'DBPROBE driver {attempt}: FAILED after {time.time() - started:.2f}s: {exc}', flush=True)


if __name__ == '__main__':
    import MySQLdb

    print(f'DBPROBE target {HOST}:{PORT}, client library {MySQLdb._mysql.get_client_info()}', flush=True)
    for i in range(3):
        raw_greeting(i)
    for i in range(2):
        driver_connect(i)
