.PHONY : all
all:
	scp app.js root@192.168.0.100:/root/epd/
	scp package.json root@192.168.0.100:/root/epd/
	scp package-lock.json root@192.168.0.100:/root/epd/
	ssh root@192.168.0.100 'cd /root/epd; npm install'
